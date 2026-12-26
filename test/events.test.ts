import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient } from "../src/client.js";
import { createRoolEvents, type RoolClientEvent } from "../src/events.js";

test("empty polls and network retries do not emit extra resyncs", async () => {
  const requestedTokens: Array<string | undefined> = [];
  let polls = 0;
  const events = createRoolEvents({
    poll: async (syncToken) => {
      requestedTokens.push(syncToken);
      polls++;
      if (polls === 1) {
        assert.equal(syncToken, undefined);
        return Response.json({ syncToken: "token-0", events: [] });
      }
      if (polls === 2) {
        return Response.json({ syncToken, events: [] });
      }
      if (polls === 3) throw new Error("network down");
      if (polls === 4) {
        return Response.json({ syncToken: "token-1", events: [] });
      }
      return Response.json({
        syncToken: "token-2",
        events: [
          { type: "account_changed", accountId: "account-1", timestamp: 1 },
          { type: "machine_access_requested", accountId: "account-1", timestamp: 1 },
          { type: "machine_access_changed", accountId: "account-2", timestamp: 2 },
          { type: "profile_changed", timestamp: 2 },
          { type: "email_access_changed", timestamp: 2 },
          { type: "user_app_data_changed", timestamp: 3 },
          { type: "providers_changed", accountId: "account-1", timestamp: 3 },
          { type: "mcp_providers_changed", accountId: "account-1", timestamp: 3 },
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
  });

  const received: RoolClientEvent[] = [];
  const complete = new Promise<void>((resolve) => {
    const unsubscribe = events.subscribe((event) => {
      received.push(event);
      if (received.length === 13) {
        unsubscribe();
        resolve();
      }
    });
  });
  await complete;

  assert.deepEqual(requestedTokens, [
    undefined,
    "token-0",
    "token-0",
    "token-0",
    "token-1",
  ]);
  assert.deepEqual(received, [
    { type: "resync" },
    { type: "account_changed", accountId: "account-1", timestamp: 1 },
    { type: "machine_access_requested", accountId: "account-1", timestamp: 1 },
    { type: "machine_access_changed", accountId: "account-2", timestamp: 2 },
    { type: "profile_changed", timestamp: 2 },
    { type: "email_access_changed", timestamp: 2 },
    { type: "user_app_data_changed", timestamp: 3 },
    { type: "providers_changed", accountId: "account-1", timestamp: 3 },
    { type: "mcp_providers_changed", accountId: "account-1", timestamp: 3 },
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
  const requestedTokens: Array<string | undefined> = [];
  const events = createRoolEvents({
    poll: async (syncToken) => {
      requestedTokens.push(syncToken);
      if (requestedTokens.length === 1) {
        return Response.json({ syncToken: "token-0", events: [] });
      }
      if (requestedTokens.length === 2) {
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
  assert.deepEqual(requestedTokens, [undefined, "token-0", "token-1"]);
  assert.deepEqual(received.map((event) => event.type), ["resync", "profile_changed"]);
  assert.equal(events.error, null);
});

test("maintenance messages warn once per client across resyncs and never call /v2/session", { timeout: 2_000 }, async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const first = { type: "maintenance", message: "This endpoint is deprecated.\nPlease upgrade your SDK.", timestamp: 1 } as const;
  const second = { type: "maintenance", message: "Maintenance starts at 12:00 UTC — expect interruptions.", timestamp: 2 } as const;
  const changed = { type: "profile_changed", timestamp: 3 } as const;
  const requestedTokens: Array<string | null> = [];
  const preferHeaders: Array<string | null> = [];
  let bootstraps = 0;
  const client = new RoolClient({
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.equal(url.pathname, "/v2/events");
      const token = url.searchParams.get("syncToken");
      requestedTokens.push(token);
      preferHeaders.push(new Headers(init?.headers).get("Prefer"));
      if (token === null) {
        return Response.json({ syncToken: bootstraps++ === 0 ? "initial" : "fresh", events: [] });
      }
      if (token === "initial") {
        return Response.json({ syncToken: "next", events: [first] });
      }
      if (token === "next") return new Response(null, { status: 409 });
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

  assert.equal(bootstraps, 2);
  assert.deepEqual(requestedTokens, [null, "initial", "next", null, "fresh"]);
  assert.deepEqual(preferHeaders, [null, "wait=45", "wait=45", null, "wait=45"]);
  assert.deepEqual(received, [
    { type: "resync" }, first,
    { type: "resync" }, first, second, changed,
  ]);
  assert.deepEqual(observed, received);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [[first.message], [second.message]]);
  assert.equal(client.events.error, null);
});

test("malformed maintenance payloads are not logged and do not block later events", { timeout: 2_000 }, async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const events = createRoolEvents({
    poll: async (syncToken) => {
      if (syncToken === undefined) {
        return Response.json({ syncToken: "initial", events: [] });
      }
      return Response.json({
        syncToken: "next",
        events: [
          { type: "maintenance", timestamp: 1 },
          { type: "maintenance", message: 123, timestamp: 2 },
          { type: "profile_changed", timestamp: 3 },
        ],
      });
    },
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
  assert.deepEqual(received.map(event => event.type), ["resync", "profile_changed"]);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(events.error, null);
});

test("an invalid token bootstraps a fresh cursor and emits resync", async () => {
  const cursors = ["expired", "fresh"];
  let polls = 0;
  const events = createRoolEvents({
    poll: async (syncToken) => {
      polls++;
      if (syncToken === undefined) {
        const next = cursors.shift();
        if (!next) throw new Error("Unexpected bootstrap request");
        return Response.json({ syncToken: next, events: [] });
      }
      if (syncToken === "expired") {
        return new Response(null, { status: 409 });
      }
      assert.equal(syncToken, "fresh");
      return Response.json({
        syncToken: "next",
        events: [{ type: "user_app_data_changed", timestamp: 1 }],
      });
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

  assert.equal(polls, 4);
  assert.deepEqual(
    received.map((event) => event.type),
    ["resync", "resync", "user_app_data_changed"],
  );
});
