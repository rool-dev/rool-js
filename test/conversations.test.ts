import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, type MachineRunEvent, type RoolClientEvent } from "../src/index.js";

const chatPath = "/v2/machines/machine/agents/rool/conversations/chat";

test("prompt starts a detached run and follow reads its current stream", async () => {
  const requests: Array<{ method: string; path: string }> = [];
  let currentRun = true;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      const method = init?.method ?? "GET";
      if (url.pathname === "/v2/machines/machine/agents") return Response.json({ agents: ["rool"] });
      requests.push({ method, path: url.pathname });

      if (url.pathname !== `${chatPath}/run`) {
        throw new Error(`Unexpected request: ${method} ${url.pathname}`);
      }
      if (method === "POST") return new Response(null, { status: 202 });
      if (!currentRun) return new Response(null, { status: 404 });

      currentRun = false;
      return new Response(
        [
          JSON.stringify({
            type: "output.delta",
            content: { type: "text", text: "Hello" },
          }),
          JSON.stringify({
            type: "output.delta",
            content: {
              type: "tool_call",
              id: "call_1",
              name: "exec_shell",
              arguments: { command: "printf result" },
            },
          }),
          JSON.stringify({
            type: "output.delta",
            content: {
              type: "tool_result",
              id: "call_1",
              content: [{ type: "text", text: "result" }],
            },
          }),
          JSON.stringify({ type: "completed", finish: "stop" }),
          "",
        ].join("\n"),
        { headers: { "Content-Type": "application/x-ndjson" } },
      );
    },
  });

  const agent = await client.machine("machine").agent("rool");
  const conversation = agent.conversation("chat");

  await conversation.prompt("Say hello");

  assert.deepEqual(
    requests.map(({ method, path }) => ({ method, path })),
    [
      {
        method: "POST",
        path: `${chatPath}/run`,
      },
    ],
  );
  const events: MachineRunEvent[] = [];
  assert.equal(
    await conversation.follow({ onEvent: (event) => events.push(event) }),
    true,
  );
  assert.deepEqual(events, [
    {
      type: "output.delta",
      content: { type: "text", text: "Hello" },
    },
    {
      type: "output.delta",
      content: {
        type: "tool_call",
        id: "call_1",
        name: "exec_shell",
        arguments: { command: "printf result" },
      },
    },
    {
      type: "output.delta",
      content: {
        type: "tool_result",
        id: "call_1",
        content: [{ type: "text", text: "result" }],
      },
    },
    { type: "completed", finish: "stop" },
  ]);
  assert.equal(await conversation.follow(), false);
  assert.equal(requests.filter(({ method }) => method === "GET").length, 2);
});

test("follow skips unknown events, including the final unterminated line", async () => {
  const client = new RoolClient({
    fetch: async (input) => {
      if (String(input).endsWith("/agents")) return Response.json({ agents: ["rool"] });
      return new Response([
        { type: "future_event", content: null },
        { type: "keepalive" },
        { type: "output.delta", content: { type: "text", text: "Hello" } },
        { type: "future_event" },
        { type: "completed", finish: "stop" },
        { type: "future_event" },
      ].map((event) => JSON.stringify(event)).join("\n"));
    },
  });
  const agent = await client.machine("machine").agent("rool");
  const events: MachineRunEvent[] = [];
  assert.equal(await agent.conversation("chat").follow({ onEvent: (event) => events.push(event) }), true);
  assert.deepEqual(events, [
    { type: "keepalive" },
    { type: "output.delta", content: { type: "text", text: "Hello" } },
    { type: "completed", finish: "stop" },
  ]);
});

test("watch catches up, follows the current run, and settles saved turns", async () => {
  const user = {
    id: "turn_user",
    createdAt: "2026-01-01T00:00:00.000Z",
    role: "user",
    content: [{ type: "text", text: "Hello" }],
  };
  const assistant = {
    id: "turn_assistant",
    createdAt: "2026-01-01T00:00:01.000Z",
    role: "assistant",
    content: [{ type: "text", text: "Hi" }],
    finish: "stop",
  };
  const turnRequests: string[] = [];
  let runSettled = false;

  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      if (url.pathname === "/v2/machines/machine/agents") return Response.json({ agents: ["rool"] });
      if (url.pathname === "/v2/events") {
        if (!url.searchParams.has("syncToken")) {
          return Response.json({ syncToken: "token", events: [] });
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      }
      if (url.pathname === `${chatPath}/turns`) {
        turnRequests.push(`${url.pathname}${url.search}`);
        if (!url.searchParams.has("after")) {
          return Response.json({
            turns: [user],
            reset: true,
            isRunning: true,
          });
        }
        return Response.json({
          turns: runSettled ? [assistant] : [],
          reset: false,
          isRunning: !runSettled,
        });
      }
      if (url.pathname === `${chatPath}/run`) {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `${JSON.stringify({
                    type: "output.delta",
                    content: { type: "text", text: "Hi" },
                  })}\n`,
                ),
              );
              setTimeout(() => {
                runSettled = true;
                controller.enqueue(
                  encoder.encode(
                    `${JSON.stringify({ type: "completed", finish: "stop" })}\n`,
                  ),
                );
                controller.close();
              }, 10);
            },
          }),
          { headers: { "Content-Type": "application/x-ndjson" } },
        );
      }
      throw new Error(
        `Unexpected request: ${init?.method ?? "GET"} ${url.pathname}`,
      );
    },
  });

  const agent = await client.machine("machine").agent("rool");
  const conversation = agent.conversation("chat");
  let sawOutput = false;
  let finish = () => {};
  const settled = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const stop = conversation.watch((view) => {
    sawOutput ||= view.output.some(
      (part) => part.type === "text" && part.text === "Hi",
    );
    if (
      !view.loading &&
      !view.isRunning &&
      view.turns.some((turn) => turn.id === "turn_assistant")
    ) {
      finish();
    }
  });

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      settled,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error("watch did not settle")),
          2_000,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  stop();

  assert.equal(sawOutput, true);
  assert(
    turnRequests.some((path) => path.endsWith("?after=turn_user")),
    "watch did not request turns after its saved user turn",
  );
});

test("a change wakes only the watched agent with that conversation ID", async (t) => {
  const requests: string[] = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async input => {
      const path = new URL(String(input)).pathname;
      if (path === "/v2/machines/machine/agents") return Response.json({ agents: ["rool", "base"] });
      requests.push(path);
      return Response.json({ turns: [], reset: true, isRunning: false });
    },
  });
  const listeners = new Set<(event: RoolClientEvent) => void>();
  t.mock.method(client.events, "subscribe", (listener: (event: RoolClientEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  const machine = client.machine("machine");
  const [rool, base] = await machine.listAgents();
  assert(rool && base);
  const stopStock = rool.conversation("chat").watch(() => {});
  const stopBase = base.conversation("chat").watch(() => {});
  try {
    await new Promise(resolve => setImmediate(resolve));
    const baseTurns = "/v2/machines/machine/agents/base/conversations/chat/turns";
    assert.deepEqual(requests, [`${chatPath}/turns`, baseTurns]);
    for (const listener of listeners) listener({ type: "conversation_changed", machineId: "machine", agentId: "base", conversationId: "chat", timestamp: 1 });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests.slice(2), [baseTurns]);
  } finally {
    stopBase();
    stopStock();
  }
});

test("conversation instructions round-trip through their own resource", async () => {
  let savedInstructions = "";
  const instructionsPath = `${chatPath}/instructions`;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      if (url.pathname === "/v2/machines/machine/agents") return Response.json({ agents: ["rool"] });
      assert.equal(url.pathname, instructionsPath);
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        const body = JSON.parse(String(init?.body)) as {
          instructions: string;
        };
        savedInstructions = body.instructions.trim();
      } else {
        assert.equal(method, "GET");
      }
      return Response.json({ instructions: savedInstructions });
    },
  });

  const agent = await client.machine("machine").agent("rool");
  const conversation = agent.conversation("chat");

  assert.equal(await conversation.getInstructions(), "");
  assert.equal(
    await conversation.replaceInstructions("  Answer in French.\n"),
    "Answer in French.",
  );
  assert.equal(await conversation.getInstructions(), "Answer in French.");
  assert.equal(await conversation.replaceInstructions(""), "");
});

test("prompt sends run options", async () => {
  let runInput: unknown;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      if (url.pathname === "/v2/machines/machine/agents") return Response.json({ agents: ["rool"] });
      if (
        init?.method !== "POST" ||
        url.pathname !== `${chatPath}/run`
      ) {
        throw new Error(
          `Unexpected request: ${init?.method ?? "GET"} ${url.pathname}`,
        );
      }
      runInput = JSON.parse(String(init.body));
      return new Response(null, { status: 202 });
    },
  });

  const agent = await client.machine("machine").agent("rool");
  await agent.conversation("chat").prompt("Count the records", {
    model: "rool-1",
    effort: "standard",
    readOnly: true,
    responseSchema: {
      type: "object",
      properties: { count: { type: "integer" } },
      required: ["count"],
    },
    appInstructions: "Show files as widgets.",
  });

  assert.deepEqual(runInput, {
    content: [{ type: "text", text: "Count the records" }],
    model: "rool-1",
    effort: "standard",
    readOnly: true,
    responseSchema: {
      type: "object",
      properties: { count: { type: "integer" } },
      required: ["count"],
    },
    appInstructions: "Show files as widgets.",
  });
});

test("prompt rejects an effort without its model", async () => {
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      if (url.pathname === "/v2/machines/machine/agents") return Response.json({ agents: ["rool"] });
      throw new Error(`Unexpected request: ${url.pathname}`);
    },
  });

  const agent = await client.machine("machine").agent("rool");
  await assert.rejects(
    agent.conversation("chat").prompt("Count the records", {
      effort: "standard",
    }),
    /effort requires a model/,
  );
});

test("follow fails when the run stream stalls", async () => {
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      if (url.pathname === "/v2/machines/machine/agents") return Response.json({ agents: ["rool"] });
      if (url.pathname !== `${chatPath}/run`) {
        throw new Error(`Unexpected request: GET ${url.pathname}`);
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const delta = JSON.stringify({
            type: "output.delta",
            content: { type: "text", text: "Hello" },
          });
          controller.enqueue(new TextEncoder().encode(`${delta}\n`));
          // Never close: the connection has gone half-open.
        },
      });
      return new Response(body, {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    },
  });

  const events: MachineRunEvent[] = [];
  const agent = await client.machine("machine").agent("rool");
  await assert.rejects(
    agent.conversation("chat").follow({
      onEvent: (event) => events.push(event),
      stallTimeoutMs: 50,
    }),
    /stalled/,
  );
  assert.deepEqual(events, [
    { type: "output.delta", content: { type: "text", text: "Hello" } },
  ]);
});
