import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, RoolProblem } from "../src/index.js";

const collectionPath = "/v2/machines/machine/agents/rool/conversations";
const metadata = {
  name: "Research",
  visibility: "private" as const,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  isRunning: false,
};

function setup(respond: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  const requests: Array<{ path: string; method: string; body: unknown }> = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      requests.push({ path: url.pathname, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return respond(url.pathname, init);
    },
  });
  return { machine: client.machine("machine"), requests };
}

async function setupAgent(respond: Parameters<typeof setup>[0]) {
  const { machine, requests } = setup((path, init) => path === "/v2/machines/machine/agents"
    ? Response.json({ agents: ["rool"] }) : respond(path, init));
  const agent = await machine.agent("rool");
  assert.deepEqual(requests.shift(), { path: "/v2/machines/machine/agents", method: "GET", body: undefined });
  return { agent, requests };
}

test("listAgents wraps the backend names in one request, without fetching their definitions", async () => {
  const { signal } = new AbortController();
  const { machine, requests } = setup((path, init) => {
    assert.equal(path, "/v2/machines/machine/agents");
    assert.equal(init?.signal, signal);
    return Response.json({ agents: ["base", "custom-agent", "rool"] });
  });
  const agents = await machine.listAgents({ signal });
  assert.deepEqual(agents.map(agent => agent.id), ["base", "custom-agent", "rool"]);
  assert.equal(agents[2]?.conversation("chat").agentId, "rool");
  assert.equal(requests.length, 1);
});

test("agent conversation handles are lazy, cached and validate IDs", async () => {
  const { agent, requests } = await setupAgent(() => { throw new Error("Unexpected request"); });
  const conversation = agent.conversation("chat");
  assert.equal(conversation.id, "chat");
  assert.equal(conversation.machineId, "machine");
  assert.equal(conversation.agentId, "rool");
  assert.equal(agent.conversation("chat"), conversation);
  assert.throws(() => agent.conversation("../bad"), /conversationId/);
  assert.deepEqual(requests, []);
});

test("selection trusts current discovery, not spelling or a previously cached handle", async () => {
  let names = ["rool", "New.Name"];
  const { machine, requests } = setup(path => {
    assert.equal(path, "/v2/machines/machine/agents");
    return Response.json({ agents: names });
  });
  await assert.rejects(machine.agent("missing"), /No agent named "missing"/);
  const agent = await machine.agent("New.Name");
  assert.equal(agent.conversation("chat").agentId, "New.Name");
  names = ["rool"];
  await assert.rejects(machine.agent("New.Name"), /No agent named "New.Name"/);
  assert.equal(requests.length, 3);
});

test("a discovery error is not reported as an unknown agent", async () => {
  const { machine } = setup(() => Response.json({ title: "Forbidden", status: 403, code: "forbidden" }, { status: 403 }));
  await assert.rejects(machine.agent("base"), error => error instanceof RoolProblem && error.status === 403);
});

test("create, list, get and delete conversations use stock agent routes", async () => {
  let deleted = false;
  const { agent, requests } = await setupAgent((path, init) => {
    if (init?.method === "DELETE") {
      deleted = true;
      return new Response(null, { status: 204 });
    }
    if (deleted) return new Response(null, { status: 404 });
    if (path === `${collectionPath}/chat/turns`) return Response.json({ turns: [], reset: true, isRunning: false });
    if (path === collectionPath) return Response.json({ conversations: { chat: metadata } });
    assert.equal(path, `${collectionPath}/chat`);
    return Response.json(metadata);
  });
  const conversation = await agent.createConversation({ id: "chat", name: "Research" });
  assert.equal(conversation, agent.conversation("chat"));
  assert.deepEqual(requests[0], {
    path: `${collectionPath}/chat`,
    method: "PUT",
    body: { name: "Research", visibility: "private" },
  });
  assert.deepEqual(await agent.listConversations(), [{ id: "chat", agentId: "rool", ...metadata }]);
  assert.deepEqual(await conversation.get(), { ...metadata, turns: [] });
  await conversation.delete();
  assert.equal(await conversation.get(), undefined);
  assert.notEqual(agent.conversation("chat"), conversation);
});

test("a selected agent owns the whole conversation lifecycle, even with a shared bare ID", async () => {
  const agentId = "custom-agent";
  const listPath = `/v2/machines/machine/agents/${agentId}/conversations`;
  const path = `${listPath}/chat`;
  const { machine, requests } = setup((url, init) => {
    if (url === "/v2/machines/machine/agents") return Response.json({ agents: ["rool", agentId] });
    if (url === listPath) return Response.json({ agent: agentId, conversations: { chat: metadata } });
    if (url === `${path}/turns`) return Response.json({ turns: [], reset: true, isRunning: false });
    if (url === `${path}/run` && (init?.method ?? "GET") === "GET") return new Response('{"type":"completed"}\n');
    if (url === `${path}/instructions`) return Response.json({ instructions: "Be brief" });
    return Response.json(metadata);
  });
  const [rool, agent] = await machine.listAgents();
  assert(rool && agent);
  const stock = rool.conversation("chat");
  const chat = await agent.prompt("Hello", { id: "chat" });
  assert.notEqual(stock, chat);
  assert.equal(chat, agent.conversation("chat"));
  assert.deepEqual(await agent.listConversations(), [{ id: "chat", agentId, ...metadata }]);
  await chat.rename("Renamed");
  await chat.replaceInstructions("Be brief");
  assert.equal(await chat.getInstructions(), "Be brief");
  assert.equal(await chat.follow(), true);
  assert.equal(await chat.cancel(), true);
  await chat.delete();
  assert.equal(rool.conversation("chat"), stock);
  assert.notEqual(agent.conversation("chat"), chat);
  assert.deepEqual(requests.map(r => `${r.method} ${r.path}`), [
    "GET /v2/machines/machine/agents",
    `PUT ${path}`, `POST ${path}/run`, `GET ${listPath}`, `GET ${path}`, `GET ${path}/turns`, `PUT ${path}`,
    `PUT ${path}/instructions`, `GET ${path}/instructions`, `GET ${path}/run`, `DELETE ${path}/run`, `DELETE ${path}`,
  ]);
  assert.deepEqual(requests[2]?.body, { content: [{ type: "text", text: "Hello" }] });
});

test("agent.prompt creates a private conversation and returns at acceptance without following", async () => {
  const { agent, requests } = await setupAgent((_path, init) => init?.method === "POST"
    ? new Response(null, { status: 202 })
    : Response.json(metadata));
  const chat = await agent.prompt("Hello", {
    model: "rool-1",
    effort: "standard",
    attachments: ["/rool-drive/report.pdf"],
  });
  assert.equal(chat.machineId, agent.machineId);
  assert.equal(chat, agent.conversation(chat.id));
  assert.match(chat.id, /^[A-Za-z0-9-]+$/);
  assert.deepEqual(requests, [
    { path: `${collectionPath}/${chat.id}`, method: "PUT", body: { visibility: "private" } },
    { path: `${collectionPath}/${chat.id}/run`, method: "POST", body: {
      content: [{ type: "text", text: "Hello" }, { type: "attachment", path: "/rool-drive/report.pdf" }],
      model: "rool-1",
      effort: "standard",
    } },
  ]);
});

test("agent.prompt accepts explicit creation options and propagates failures without deleting history", async () => {
  const { agent, requests } = await setupAgent((_path, init) => init?.method === "POST"
    ? Response.json({ type: "about:blank", title: "Busy", status: 409, code: "current_run_exists" }, { status: 409 })
    : Response.json(metadata));
  await assert.rejects(agent.prompt("Hello", { id: "chat", name: "Research", visibility: "shared" }),
    (error) => error instanceof RoolProblem && error.status === 409);
  assert.deepEqual(requests.map((request) => request.method), ["PUT", "POST"]);
  assert.deepEqual(requests[0]?.body, { name: "Research", visibility: "shared" });
});

test("conversation run cancellation returns false when no run exists", async () => {
  const { agent, requests } = await setupAgent(() => new Response(null, { status: 404 }));
  assert.equal(await agent.conversation("chat").cancel(), false);
  assert.deepEqual(requests, [{ path: `${collectionPath}/chat/run`, method: "DELETE", body: undefined }]);
});

test("explicit creation can prepare instructions before prompting", async () => {
  const { agent, requests } = await setupAgent((path, init) => {
    if (path.endsWith("/instructions")) return Response.json({ instructions: "Be brief" });
    if (init?.method === "POST") return new Response(null, { status: 202 });
    return Response.json(metadata);
  });
  const chat = await agent.createConversation({ id: "chat", visibility: "shared" });
  await chat.replaceInstructions("Be brief");
  await chat.prompt("Hello", { replaceTurnId: "turn_old", responseSchema: { type: "object" } });
  assert.deepEqual(requests.map(({ method, path }) => `${method} ${path}`), [
    `PUT ${collectionPath}/chat`,
    `PUT ${collectionPath}/chat/instructions`,
    `POST ${collectionPath}/chat/run`,
  ]);
  assert.deepEqual(requests[2]?.body, {
    content: [{ type: "text", text: "Hello" }],
    replaceTurnId: "turn_old",
    responseSchema: { type: "object" },
  });
});

test("prompt accepts any clean absolute attachment path and attachment-only prompts", async () => {
  const { agent, requests } = await setupAgent(() => new Response(null, { status: 202 }));
  const chat = agent.conversation("chat");
  await chat.prompt("", { attachments: ["/tmp/photo.png", "/home/user/My Report.pdf"] });
  assert.deepEqual(requests, [{
    path: `${collectionPath}/chat/run`,
    method: "POST",
    body: {
      content: [
        { type: "attachment", path: "/tmp/photo.png" },
        { type: "attachment", path: "/home/user/My Report.pdf" },
      ],
    },
  }]);
  await assert.rejects(chat.prompt(""), /Prompt text or attachments are required/);
  for (const bad of ["/", "relative.txt", "/a/b/", "/a//b", "/a/../b", "/a/./b", "/a\0b"]) {
    await assert.rejects(
      chat.prompt("hi", { attachments: [bad as `/${string}`] }),
      /Invalid attachment path/,
    );
  }
});
