import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, RoolProblem } from "../src/index.js";
test("machine search encodes the query and forwards scope, cursor and cancellation", async () => {
  const controller = new AbortController();
  const page = { results: [{ type: "conversations", agentId: "base", conversationId: "chat", path: "/agents/base/conversations/chat", title: "Budget", snippet: "R&D", modifiedAt: "2026-01-01T00:00:00Z", score: 1 }], nextCursor: null, incomplete: false };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/v2/machines/test/agents") return Response.json({ agents: ["base"] });
      assert.equal(url.pathname, "/v2/machines/test/search");
      assert.equal(url.searchParams.get("q"), "R&D / café?");
      assert.equal(url.searchParams.get("types"), "conversations,objects");
      assert.equal(url.searchParams.get("cursor"), "next");
      assert.equal(url.searchParams.get("limit"), "10");
      assert.equal(init?.signal, controller.signal);
      return Response.json(page);
    },
  });
  const machine = client.machine("test");
  const resultPage = await machine.search({
      query: "R&D / café?",
      types: ["conversations", "objects"],
      cursor: "next",
      limit: 10,
      signal: controller.signal,
    });
  assert.deepEqual(resultPage, page);
  const hit = resultPage.results[0];
  assert(hit?.type === "conversations");
  const agent = await machine.agent(hit.agentId);
  assert.equal(agent.conversation(hit.conversationId).agentId, "base");
});

test("machine search uses server defaults and preserves busy errors for callers", async () => {
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input) => {
      const url = new URL(String(input));
      assert.deepEqual([...url.searchParams], [["q", "lighthouse"]]);
      return Response.json(
        {
          type: "about:blank",
          title: "Search is busy",
          status: 429,
          code: "search_busy",
        },
        { status: 429 },
      );
    },
  });
  await assert.rejects(
    client.machine("test").search({ query: "lighthouse" }),
    (error: unknown) =>
      error instanceof RoolProblem &&
      error.status === 429 &&
      error.code === "search_busy",
  );
});

test("machine search never sends an already cancelled query", async () => {
  const controller = new AbortController();
  controller.abort();
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async () => {
      throw new Error("Cancelled search reached the network");
    },
  });
  await assert.rejects(
    client.machine("test").search({
      query: "lighthouse",
      signal: controller.signal,
    }),
    { name: "AbortError" },
  );
});
