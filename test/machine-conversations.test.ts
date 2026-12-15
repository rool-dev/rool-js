import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { RoolClient, RoolProblem } from "../src/index.js";
import { agentFailure, execBody, execReply } from "./helpers/exec.js";

const execPath = "/v2/machines/machine/exec";
const collectionPath = "/v2/machines/machine/agents/rool/conversations";
const runner = "'/usr/lib/rool/runners/rool-llm'";
const metadata = {
  name: "Research",
  visibility: "private" as const,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  isRunning: false,
};

function setup(respond: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  const requests: Array<{ path: string; method: string; body: ReturnType<typeof execBody> }> = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(String(input));
      requests.push({ path: url.pathname, method: init?.method ?? "GET", body: init?.body ? execBody(init) : undefined! });
      return respond(url.pathname, init);
    },
  });
  return { machine: client.machine("machine"), requests };
}

async function setupAgent(respond: Parameters<typeof setup>[0]) {
  const { machine, requests } = setup((path, init) => path === execPath && execBody(init).command === `${runner} 'agents'`
    ? execReply('["rool"]') : respond(path, init));
  const agent = await machine.agent("rool");
  assert.deepEqual(requests.shift(), { path: execPath, method: "POST", body: { command: `${runner} 'agents'` } });
  return { agent, requests };
}

function command(init?: RequestInit): string {
  return execBody(init).command;
}

function listing(id = "chat"): Response {
  return execReply(JSON.stringify({ conversations: { [id]: metadata } }));
}

test("listAgents executes discovery once, validates names and forwards cancellation", async () => {
  const { signal } = new AbortController();
  const { machine, requests } = setup((path, init) => {
    assert.equal(path, execPath);
    assert.equal(init?.signal, signal);
    assert.equal(command(init), `${runner} 'agents'`);
    return execReply('["base", "custom-agent", "rool", "../bad", "New.Name", "bad-"]');
  });
  const agents = await machine.listAgents({ signal });
  assert.deepEqual(agents.map(agent => agent.id), ["base", "custom-agent", "rool"]);
  assert.equal(agents[2]?.conversation("chat").agentId, "rool");
  assert.equal(requests.length, 1);
});

test("agent conversation handles are lazy, cached and validate IDs", async () => {
  const { agent, requests } = await setupAgent(() => { throw new Error("Unexpected request"); });
  const conversation = agent.conversation("chat");
  assert.equal(conversation.machineId, "machine");
  assert.equal(conversation.agentId, "rool");
  assert.equal(agent.conversation("chat"), conversation);
  assert.throws(() => agent.conversation("../bad"), /conversationId/);
  assert.deepEqual(requests, []);
});

test("selection trusts current discovery rather than a previously cached handle", async () => {
  let names = ["rool", "new-agent"];
  const { machine, requests } = setup(path => {
    assert.equal(path, execPath);
    return execReply(JSON.stringify(names));
  });
  await assert.rejects(machine.agent("missing"), /No agent named "missing"/);
  const agent = await machine.agent("new-agent");
  assert.equal(agent.conversation("chat").agentId, "new-agent");
  names = ["rool"];
  await assert.rejects(machine.agent("new-agent"), /No agent named "new-agent"/);
  assert.equal(requests.length, 3);
});

test("discovery rejects malformed output and preserves exec permission failures", async () => {
  for (const stdout of ['{}', '["rool", 1]', 'null', 'not json']) {
    const { machine } = setup(() => execReply(stdout));
    await assert.rejects(machine.listAgents());
  }
  const { machine } = setup(() => Response.json({ title: "Forbidden", status: 403, code: "forbidden" }, { status: 403 }));
  await assert.rejects(machine.agent("base"), error => error instanceof RoolProblem && error.status === 403);
});

test("create, get and delete use exec while collection listing and turns keep their routes", async () => {
  let deleted = false;
  const { agent, requests } = await setupAgent((path, init) => {
    if (path === collectionPath) return Response.json({ conversations: { chat: metadata } });
    if (path === `${collectionPath}/chat/turns`) return Response.json({ turns: [], reset: true, isRunning: false });
    assert.equal(path, execPath);
    if (command(init).includes("'delete'")) {
      deleted = true;
      return execReply("");
    }
    if (deleted) return agentFailure("conversation_not_found");
    if (command(init).includes("'new'")) return execReply("/agents/rool/conversations/chat\n");
    return listing();
  });
  const conversation = await agent.createConversation({ id: "chat", name: "Research" });
  assert.equal(conversation, agent.conversation("chat"));
  assert.deepEqual(requests.slice(0, 2).map(r => r.body), [
    { command: `${runner} 'new' 'rool' '-id' 'chat' '-name' 'Research'` },
    { command: `${runner} 'list' 'chat' '-agent' 'rool'` },
  ]);
  assert.deepEqual(await agent.listConversations(), [{ id: "chat", agentId: "rool", ...metadata }]);
  assert.deepEqual(await conversation.get(), { ...metadata, turns: [] });
  await conversation.delete();
  assert.equal(await conversation.get(), undefined);
  assert.notEqual(agent.conversation("chat"), conversation);
});

test("replace updates an existing conversation using stdin, sharing and readback", async () => {
  const signal = new AbortController().signal;
  const name = "O'Brien $(touch /tmp/not-run)\n`id`";
  const { agent, requests } = await setupAgent((path, init) => {
    assert.equal(path, execPath);
    assert.equal(init?.signal, signal);
    if (command(init).includes("'new'")) return agentFailure("conversation_exists");
    if (command(init).includes("'list'")) return listing();
    return execReply("");
  });
  assert.deepEqual(await agent.conversation("chat").replace({ name, visibility: "shared" }, { signal }), metadata);
  const args = JSON.parse(execFileSync("bash", ["-c", `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' ${requests[0]!.body.command}`], { encoding: "utf8" }));
  assert.deepEqual(args, ["/usr/lib/rool/runners/rool-llm", "new", "rool", "-id", "chat", "-name", name, "-shared"]);
  assert.deepEqual(requests.slice(1).map(r => r.body), [
    { command: `${runner} 'set' 'chat' '-agent' 'rool' 'name' '-'`, stdin: name },
    { command: `${runner} 'share' 'chat' '-agent' 'rool'` },
    { command: `${runner} 'list' 'chat' '-agent' 'rool'` },
  ]);
  requests.length = 0;
  await agent.conversation("chat").replace({ visibility: "private" }, { signal });
  assert.deepEqual(requests[1]?.body, { command: `${runner} 'set' 'chat' '-agent' 'rool' 'name' '-'`, stdin: "" });
  assert.equal(requests[2]?.body.command, `${runner} 'unshare' 'chat' '-agent' 'rool'`);
});

test("a selected agent owns exec commands and the untouched run and streaming routes", async () => {
  const agentId = "custom-agent";
  const listPath = `/v2/machines/machine/agents/${agentId}/conversations`;
  const path = `${listPath}/chat`;
  const { machine, requests } = setup((url, init) => {
    if (url === execPath) {
      const cmd = command(init);
      if (cmd === `${runner} 'agents'`) return execReply(JSON.stringify(["rool", agentId]));
      if (cmd.includes("'list'")) return listing();
      if (cmd.includes("'get'")) return execReply("Be brief\n");
      if (cmd.includes("'stop'")) return execReply("stop requested\n");
      return execReply("");
    }
    if (url === listPath) return Response.json({ conversations: { chat: metadata } });
    if (url === `${path}/turns`) return Response.json({ turns: [], reset: true, isRunning: false });
    assert.equal(url, `${path}/run`);
    return init?.method === "POST" ? new Response(null, { status: 202 }) : new Response('{"type":"completed"}\n');
  });
  const [rool, agent] = await machine.listAgents();
  assert(rool && agent);
  const stock = rool.conversation("chat");
  const chat = await agent.prompt("Hello", { id: "chat" });
  assert.notEqual(stock, chat);
  assert.deepEqual(await agent.listConversations(), [{ id: "chat", agentId, ...metadata }]);
  await chat.rename("Renamed");
  await chat.replaceInstructions("Be brief");
  assert.equal(await chat.getInstructions(), "Be brief");
  assert.equal(await chat.follow(), true);
  assert.equal(await chat.cancel(), true);
  await chat.delete();
  assert.equal(rool.conversation("chat"), stock);
  assert.notEqual(agent.conversation("chat"), chat);
  for (const request of requests.slice(1).filter(r => r.path === execPath)) assert(request.body.command.includes("'custom-agent'"));
  assert.deepEqual(requests.filter(r => r.path !== execPath).map(r => `${r.method} ${r.path}`), [
    `POST ${path}/run`, `GET ${listPath}`, `GET ${path}/turns`, `GET ${path}/run`,
  ]);
});

test("agent.prompt creates before acceptance and propagates failures without deleting history", async () => {
  let fail = false;
  const { agent, requests } = await setupAgent((path, init) => {
    if (path === execPath) {
      if (command(init).includes("'new'")) return execReply("");
      const id = /'list' '([^']+)'/.exec(command(init))![1];
      return listing(id);
    }
    return fail ? Response.json({ title: "Busy", status: 409, code: "current_run_exists" }, { status: 409 }) : new Response(null, { status: 202 });
  });
  const chat = await agent.prompt("Hello", { model: "rool-1", effort: "standard", attachments: ["/rool-drive/report.pdf"] });
  assert.equal(chat, agent.conversation(chat.id));
  assert.match(chat.id, /^[A-Za-z0-9-]+$/);
  assert.equal(requests[0]?.body.command, `${runner} 'new' 'rool' '-id' '${chat.id}'`);
  assert.deepEqual(requests[2], { path: `${collectionPath}/${chat.id}/run`, method: "POST", body: {
    content: [{ type: "text", text: "Hello" }, { type: "attachment", path: "/rool-drive/report.pdf" }], model: "rool-1", effort: "standard",
  } });
  requests.length = 0;
  fail = true;
  await assert.rejects(agent.prompt("Hello", { id: "chat", name: "Research", visibility: "shared" }), error => error instanceof RoolProblem && error.status === 409);
  assert.equal(requests.length, 3);
  assert.equal(requests[0]?.body.command, `${runner} 'new' 'rool' '-id' 'chat' '-name' 'Research' '-shared'`);
});

test("cancellation maps requested, idle and missing replies without swallowing other errors", async () => {
  for (const [response, expected] of [
    [() => execReply("stop requested\n"), true], [() => execReply("not running\n"), false],
    [() => agentFailure("conversation_not_found"), false], [() => agentFailure("agent_not_found"), false],
    [() => agentFailure("run_not_found"), false],
  ] as const) {
    const { agent, requests } = await setupAgent(response);
    assert.equal(await agent.conversation("chat").cancel(), expected);
    assert.equal(requests[0]?.body.command, `${runner} 'stop' 'chat' '-agent' 'rool'`);
  }
  const { agent } = await setupAgent(() => agentFailure("forbidden"));
  await assert.rejects(agent.conversation("chat").cancel(), { code: "forbidden" });
});

test("instructions preserve stdin exactly, trim the response and retain runner errors", async () => {
  const text = "  café ' $(id)\n\0  ";
  const signal = new AbortController().signal;
  let response = () => execReply("");
  const { agent, requests } = await setupAgent((_path, init) => {
    assert.equal(init?.signal, signal);
    return response();
  });
  const chat = agent.conversation("chat");
  assert.equal(await chat.replaceInstructions(text, { signal }), text.trim());
  assert.deepEqual(requests[0]?.body, { command: `${runner} 'set' 'chat' '-agent' 'rool' 'instructions' '-'`, stdin: text });
  response = () => agentFailure("instructions_too_long", { limit: 10000 });
  await assert.rejects(chat.replaceInstructions(text, { signal }), { code: "instructions_too_long", message: 'diagnostic before failure\n{"code":"instructions_too_long","limit":10000}' });
});

test("guest failures keep stderr and original codes without inventing HTTP problems", async () => {
  for (const code of ["agent_not_found", "conversation_not_found", "forbidden", "run_conflict", "disk_full", "replace_turn_not_found", "future_code"]) {
    const { agent } = await setupAgent(() => agentFailure(code));
    await assert.rejects(agent.conversation("chat").delete(), error => {
      assert(error instanceof Error);
      assert(!(error instanceof RoolProblem));
      assert(!("status" in error));
      assert("code" in error && error.code === code);
      assert.equal(error.message, `diagnostic before failure\n${JSON.stringify({ code })}`);
      return true;
    });
  }
  for (const response of [() => execReply("", "plain diagnostic", 1), () => agentFailure("unknown", { message: "plain diagnostic" })]) {
    const { agent } = await setupAgent(response);
    await assert.rejects(agent.conversation("chat").delete(), /plain diagnostic/);
  }
});

test("exec API problems pass through conversation methods unchanged", async () => {
  const problem = { type: "about:blank", title: "Not found", status: 404, code: "machine_not_found", detail: "No machine" };
  const { agent } = await setupAgent(() => Response.json(problem, { status: 404 }));
  const chat = agent.conversation("chat");
  for (const call of [() => chat.get(), () => chat.cancel(), () => chat.delete(), () => chat.replace({ visibility: "private" })]) {
    await assert.rejects(call(), error => error instanceof RoolProblem && error.code === problem.code && error.status === 404 && error.message === problem.detail);
  }
});

test("metadata is validated, missing conversations return undefined, failed creation never updates", async () => {
  for (const output of ['null', '{}', '{"conversations":{"chat":null}}', '{"conversations":{"chat":{}}}']) {
    const { agent } = await setupAgent(() => execReply(output));
    await assert.rejects(agent.conversation("chat").get(), /invalid JSON/);
  }
  const { agent } = await setupAgent(() => execReply('{"conversations":{}}'));
  assert.equal(await agent.conversation("chat").get(), undefined);
  const failed = await setupAgent(() => agentFailure("disk_full"));
  await assert.rejects(failed.agent.createConversation({ id: "chat" }), { code: "disk_full" });
  assert.equal(failed.requests.length, 1);
  for (const name of ["", " leading", "trailing ", "x".repeat(256), "nul\0name"]) {
    await assert.rejects(agent.conversation("chat").replace({ name, visibility: "private" }));
  }
});

test("an abort between create and readback prevents the next exec", async () => {
  const controller = new AbortController();
  const { agent, requests } = await setupAgent(() => {
    controller.abort();
    return execReply("");
  });
  await assert.rejects(agent.createConversation({ id: "chat", signal: controller.signal }), { name: "AbortError" });
  assert.equal(requests.length, 1);
});

test("prompt accepts clean absolute attachment paths and rejects malformed ones", async () => {
  const { agent, requests } = await setupAgent(() => new Response(null, { status: 202 }));
  const chat = agent.conversation("chat");
  await chat.prompt("", { attachments: ["/tmp/photo.png", "/home/user/My Report.pdf"] });
  assert.deepEqual(requests[0], { path: `${collectionPath}/chat/run`, method: "POST", body: {
    content: [{ type: "attachment", path: "/tmp/photo.png" }, { type: "attachment", path: "/home/user/My Report.pdf" }],
  } });
  await assert.rejects(chat.prompt(""), /Prompt text or attachments are required/);
  for (const bad of ["/", "relative.txt", "/a/b/", "/a//b", "/a/../b", "/a/./b", "/a\0b"]) {
    await assert.rejects(chat.prompt("hi", { attachments: [bad as `/${string}`] }), /Invalid attachment path/);
  }
});
