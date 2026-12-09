import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { RoolClient, RoolProblem, type MachineSearchOptions } from "../src/index.js";
import { execBody, execReply } from "./helpers/exec.js";

const hit = { type: "conversations", agentId: "base", conversationId: "chat", path: "/agents/base/conversations/chat", title: "Budget", snippet: "R&D", modifiedAt: "2026-01-01T00:00:00Z", score: 1 };

function cursor(query: string, types: string[], offset: number): string {
  const fingerprint = createHash("sha256").update(JSON.stringify([query, types])).digest("hex").slice(0, 16);
  return Buffer.from(JSON.stringify({ query: fingerprint, offset })).toString("base64url");
}

test("search quotes arguments, forwards timeout and cancellation, and preserves legacy cursors", async () => {
  const controller = new AbortController();
  const query = "-R&D / café's $(id)";
  const types = ["conversations", "objects"];
  let searches = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/machines/test/exec");
      assert.equal(init?.method, "POST");
      const body = execBody(init);
      if (body.command.endsWith("'agents'")) return execReply('["base"]');
      assert.equal(body.timeoutMs, 10_000);
      assert.equal(init?.signal, controller.signal);
      const args = JSON.parse(execFileSync("bash", ["-c", `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' ${body.command}`], { encoding: "utf8" }));
      assert.deepEqual(args, ["/usr/lib/rool/rool-tool", "machine-search", "-types", types.join(","), "-limit", "10", "-offset", String(10 + searches++), "--", query]);
      return execReply(JSON.stringify({ results: [hit], hasMore: searches === 1, incomplete: false }));
    },
  });
  const machine = client.machine("test");
  const options = { query: ` ${query} `, types: ["objects", "conversations"] as const, limit: 10, signal: controller.signal };
  const page = await machine.search({ ...options, cursor: cursor(query, types, 10) });
  assert.deepEqual(page, { results: [hit], nextCursor: cursor(query, types, 11), incomplete: false });
  assert.deepEqual(await machine.search({ ...options, cursor: page.nextCursor! }), { results: [hit], nextCursor: null, incomplete: false });
  assert.equal((await machine.agent("base")).conversation("chat").agentId, "base");
});

test("search applies defaults and retains incomplete results", async () => {
  const client = new RoolClient({
    fetch: async (_input, init) => {
      assert.deepEqual(execBody(init), {
        command: "'/usr/lib/rool/rool-tool' 'machine-search' '-types' 'conversations,files,objects' '-limit' '30' '-offset' '0' '--' 'lighthouse'",
        timeoutMs: 10_000,
      });
      return execReply('{"results":[],"hasMore":false,"incomplete":true}');
    },
  });
  assert.deepEqual(await client.machine("test").search({ query: "lighthouse" }), { results: [], nextCursor: null, incomplete: true });
});

test("search validates queries, types, limits and cursors before exec", async () => {
  const client = new RoolClient({ fetch: async () => { throw new Error("Invalid search reached the network"); } });
  const machine = client.machine("test");
  for (const options of [
    { query: " " }, { query: "x".repeat(201) }, { query: "word ".repeat(13) },
    { query: "ok", types: [] }, { query: "ok", types: ["files", "files"] }, { query: "ok", types: ["unknown"] },
    ...[0, 101, 1.5, NaN].map(limit => ({ query: "ok", limit })),
    { query: "ok", cursor: "bad" }, { query: "ok", cursor: "x".repeat(201) },
    { query: "ok", cursor: cursor("other", ["conversations", "files", "objects"], 10) },
    ...[0, 1001, 1.5].map(offset => ({ query: "ok", cursor: cursor("ok", ["conversations", "files", "objects"], offset) })),
  ]) {
    await assert.rejects(machine.search(options as MachineSearchOptions), error => error instanceof Error && !(error instanceof RoolProblem) && !("status" in error) && !error.message.includes("reached the network"));
  }
  await assert.rejects(machine.search({ query: "a\0b" }), /NUL/);
});

test("search rejects malformed guest output and surfaces exec failures", async () => {
  for (const output of ['null', '{}', '{"results":[{}],"hasMore":false,"incomplete":false}', '{"results":[],"hasMore":0,"incomplete":false}']) {
    const client = new RoolClient({ fetch: async () => execReply(output) });
    await assert.rejects(client.machine("test").search({ query: "ok" }), /invalid JSON/);
  }
  const failed = new RoolClient({ fetch: async () => execReply("", "scan failed", 1) });
  await assert.rejects(failed.machine("test").search({ query: "ok" }), /Machine search failed: scan failed/);
  const denied = new RoolClient({ fetch: async () => Response.json({ title: "Forbidden", status: 403, code: "forbidden" }, { status: 403 }) });
  await assert.rejects(denied.machine("test").search({ query: "ok" }), { code: "forbidden", status: 403 });
});

test("search never sends an already cancelled query", async () => {
  const controller = new AbortController();
  controller.abort();
  const client = new RoolClient({ fetch: async () => { throw new Error("Cancelled search reached the network"); } });
  await assert.rejects(client.machine("test").search({ query: "lighthouse", signal: controller.signal }), { name: "AbortError" });
});
