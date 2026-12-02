import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient } from "../src/index.js";

test("getUser returns only the person fields from the legacy response", async () => {
  const user = {
    id: "u1",
    email: "user@example.test",
    photoUrl: null,
    totalCreditsUsed: 42,
    createdAt: "2026-09-02T13:32:44.165Z",
    lastActivity: null,
  };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input) => {
      assert.equal(new URL(String(input)).pathname, "/v2/me");
      return Response.json({
        ...user,
        plan: "pro",
        creditsBalance: 7000,
        processedAt: user.createdAt,
        stripeStatus: "active",
        subscription: { provider: "stripe", status: "active" },
        serverOnly: true,
      });
    },
  });
  assert.deepEqual(await client.getUser(), user);
});

test("deleteUser and account deletion address different resources", async () => {
  const paths: string[] = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(init?.method, "DELETE");
      const path = new URL(String(input)).pathname;
      paths.push(path);
      return new Response(null, { status: path === "/v2/me" ? 202 : 204 });
    },
  });
  await client.deleteUser();
  await client.account("account/id").delete();
  assert.deepEqual(paths, ["/v2/me", "/v2/accounts/account%2Fid"]);
});

test("makeHome puts to the account's home route and returns the account", async () => {
  const account = { id: "a1", home: true, plan: "standard" };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/accounts/a1/home");
      assert.equal(init?.method, "PUT");
      return new Response(JSON.stringify(account), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  assert.deepEqual(await client.account("a1").makeHome(), account);
});

test("setFillLimit puts the daily limit, null included, and returns the account", async () => {
  const account = { id: "a1", fillDailyLimitUsd: null };
  const bodies: unknown[] = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/accounts/a1/fill-limit");
      assert.equal(init?.method, "PUT");
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(account), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  await client.account("a1").setFillLimit(2);
  assert.deepEqual(await client.account("a1").setFillLimit(null), account);
  assert.deepEqual(bodies, [{ dailyLimitUsd: 2 }, { dailyLimitUsd: null }]);
});

test("fill posts the dollars to move and returns the account", async () => {
  const account = { id: "a1", balanceUsd: 3, balanceCredits: 2000 };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/accounts/a1/fills");
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init?.body)), { usd: 2 });
      return new Response(JSON.stringify(account), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  assert.deepEqual(await client.account("a1").fill(2), account);
});

test("getPricing reads the pricing route, with a country when one is given", async () => {
  const paths: string[] = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input) => {
      const url = new URL(String(input));
      paths.push(url.pathname + url.search);
      return new Response(JSON.stringify({ plans: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  assert.deepEqual(await client.getPricing(), { plans: [] });
  await client.getPricing({ country: "DK" });
  assert.deepEqual(paths, ["/v2/pricing", "/v2/pricing?country=DK"]);
});
