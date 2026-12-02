import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient } from "../src/client.js";
import { createRoolEvents, type RoolClientEvent } from "../src/events.js";
import type { RoolSession } from "../src/types.js";

function session(syncToken: string): RoolSession {
  return {
    user: {
      id: "user-1",
      email: "user@example.com",
      photoUrl: null,
      totalCreditsUsed: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      lastActivity: null,
    },
    accounts: [],
    syncToken,
    profile: { name: null, marketingOptIn: false },
    userAppData: {},
    machines: [],
    server: {
      version: "test",
      minimumSdkVersion: "0.0.0",
      compatibility: "ok",
    },
  };
}

test("empty polls and network retries do not refresh the session", async () => {
  const initialSession = session("token-0");
  const requestedTokens: string[] = [];
  let polls = 0;
  let sessionRequests = 0;
  const events = createRoolEvents({
    poll: async (syncToken) => {
      requestedTokens.push(syncToken);
      polls++;
      if (polls === 1) {
        return Response.json({ syncToken, events: [] });
      }
      if (polls === 2) throw new Error("network down");
      if (polls === 3) {
        return Response.json({ syncToken: "token-1", events: [] });
      }
      return Response.json({
        syncToken: "token-2",
        events: [
          { type: "account_changed", accountId: "account-1", timestamp: 1 },
          { type: "profile_changed", timestamp: 2 },
          { type: "email_access_changed", timestamp: 2 },
          { type: "user_app_data_changed", timestamp: 3 },
          { type: "providers_changed", accountId: "account-1", timestamp: 3 },
          {
            type: "machines_changed",
            machineId: "machine-1",
            timestamp: 4,
          },
          {
            type: "machine_members_changed",
            machineId: "machine-1",
            timestamp: 5,
          },
          {
            type: "mcp_connections_changed",
            machineId: "machine-1",
            timestamp: 6,
          },
          {
            type: "conversation_changed",
            machineId: "machine-1",
            agentId: "research",
            conversationId: "conversation-1",
            timestamp: 7,
          },
        ],
      });
    },
    getSession: async () => {
      sessionRequests++;
      return initialSession;
    },
  });

  const received: RoolClientEvent[] = [];
  const complete = new Promise<void>((resolve) => {
    const unsubscribe = events.subscribe((event) => {
      received.push(event);
      if (received.length === 10) {
        unsubscribe();
        resolve();
      }
    });
  });
  await complete;

  assert.equal(sessionRequests, 1);
  assert.deepEqual(requestedTokens, [
    "token-0",
    "token-0",
    "token-0",
    "token-1",
  ]);
  assert.deepEqual(received, [
    { type: "session", session: initialSession },
    { type: "account_changed", accountId: "account-1", timestamp: 1 },
    { type: "profile_changed", timestamp: 2 },
    { type: "email_access_changed", timestamp: 2 },
    { type: "user_app_data_changed", timestamp: 3 },
    { type: "providers_changed", accountId: "account-1", timestamp: 3 },
    { type: "machines_changed", machineId: "machine-1", timestamp: 4 },
    {
      type: "machine_members_changed",
      machineId: "machine-1",
      timestamp: 5,
    },
    {
      type: "mcp_connections_changed",
      machineId: "machine-1",
      timestamp: 6,
    },
    {
      type: "conversation_changed",
      machineId: "machine-1",
      agentId: "research",
      conversationId: "conversation-1",
      timestamp: 7,
    },
  ]);
  assert.equal(events.error, null);
});

test("unknown events ignore their payload and advance the sync token", { timeout: 2_000 }, async (t) => {
  const requestedTokens: string[] = [];
  const events = createRoolEvents({
    poll: async (syncToken) => {
      requestedTokens.push(syncToken);
      if (requestedTokens.length === 1) {
        return Response.json({
          syncToken: "token-1",
          events: [
            { type: "future_event" },
            { type: "future_event", timestamp: "not a number" },
            { type: "webdav_credentials_changed", machineId: "machine-1", timestamp: 1 },
          ],
        });
      }
      return Response.json({
        syncToken: "token-2",
        events: [
          { type: "future_event", timestamp: null },
          { type: "profile_changed", timestamp: 2 },
          { type: "future_event", timestamp: 3 },
        ],
      });
    },
    getSession: async () => session("token-0"),
  });
  const received: RoolClientEvent[] = [];
  await new Promise<void>((resolve) => {
    const unsubscribe = events.subscribe((event) => {
      received.push(event);
      if (event.type === "profile_changed") {
        unsubscribe();
        resolve();
      }
    });
    t.after(unsubscribe);
  });
  assert.deepEqual(requestedTokens, ["token-0", "token-1"]);
  assert.deepEqual(received.map((event) => event.type), ["session", "profile_changed"]);
  assert.equal(events.error, null);
});

test("maintenance messages warn once per client across session resets and reach all subscribers", { timeout: 2_000 }, async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const first = { type: "maintenance", message: "This endpoint is deprecated.\nPlease upgrade your SDK.", timestamp: 1 } as const;
  const second = { type: "maintenance", message: "Maintenance starts at 12:00 UTC — expect interruptions.", timestamp: 2 } as const;
  const changed = { type: "profile_changed", timestamp: 3 } as const;
  const requestedTokens: string[] = [];
  let sessions = 0;
  const client = new RoolClient({
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/v2/session") {
        return Response.json(session(sessions++ === 0 ? "initial" : "fresh"));
      }
      assert.equal(url.pathname, "/v2/events");
      requestedTokens.push(url.searchParams.get("syncToken")!);
      if (requestedTokens.length === 1) {
        return Response.json({ syncToken: "next", events: [first] });
      }
      if (requestedTokens.length === 2) return new Response(null, { status: 409 });
      return Response.json({ syncToken: "last", events: [first, second, changed] });
    },
  });
  const received: RoolClientEvent[] = [];
  const observed: RoolClientEvent[] = [];
  const stopObserver = client.events.subscribe(event => observed.push(event));
  t.after(stopObserver);
  await new Promise<void>((resolve) => {
    const unsubscribe = client.events.subscribe(event => {
      received.push(event);
      if (event.type === "profile_changed") {
        unsubscribe();
        stopObserver();
        resolve();
      }
    });
    t.after(unsubscribe);
  });

  assert.equal(sessions, 2);
  assert.deepEqual(requestedTokens, ["initial", "next", "fresh"]);
  assert.deepEqual(received, [
    { type: "session", session: session("initial") }, first,
    { type: "session", session: session("fresh") }, first, second, changed,
  ]);
  assert.deepEqual(observed, received);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [[first.message], [second.message]]);
  assert.equal(client.events.error, null);
});

test("malformed maintenance payloads are not logged and do not block later events", { timeout: 2_000 }, async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const events = createRoolEvents({
    getSession: async () => session("initial"),
    poll: async () => Response.json({
      syncToken: "next",
      events: [
        { type: "maintenance", timestamp: 1 },
        { type: "maintenance", message: 123, timestamp: 2 },
        { type: "profile_changed", timestamp: 3 },
      ],
    }),
  });
  const received: RoolClientEvent[] = [];
  await new Promise<void>((resolve) => {
    const unsubscribe = events.subscribe(event => {
      received.push(event);
      if (event.type === "profile_changed") {
        unsubscribe();
        resolve();
      }
    });
    t.after(unsubscribe);
  });
  assert.deepEqual(received.map(event => event.type), ["session", "profile_changed"]);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(events.error, null);
});

test("an invalid token fetches a new session", async () => {
  const sessions = [session("expired"), session("fresh")];
  let polls = 0;
  const events = createRoolEvents({
    poll: async (syncToken) => {
      polls++;
      if (polls === 1) {
        assert.equal(syncToken, "expired");
        return new Response(null, { status: 409 });
      }
      assert.equal(syncToken, "fresh");
      return Response.json({
        syncToken: "next",
        events: [{ type: "user_app_data_changed", timestamp: 1 }],
      });
    },
    getSession: async () => {
      const next = sessions.shift();
      if (!next) throw new Error("Unexpected session request");
      return next;
    },
  });

  const received: RoolClientEvent[] = [];
  const complete = new Promise<void>((resolve) => {
    const unsubscribe = events.subscribe((event) => {
      received.push(event);
      if (event.type === "user_app_data_changed") {
        unsubscribe();
        resolve();
      }
    });
  });
  await complete;

  assert.deepEqual(
    received.map((event) => event.type),
    ["session", "session", "user_app_data_changed"],
  );
});
