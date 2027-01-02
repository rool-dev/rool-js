import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, type RoolAccount } from "../src/index.js";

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
  assert.deepEqual(await client.user.get(), user);
});

test("user deletion and account deletion address different resources and evict account handle", async () => {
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
  await client.user.delete();
  const handle = client.account("account/id");
  assert.equal(client.account("account/id"), handle);
  await handle.delete();
  assert.notEqual(client.account("account/id"), handle);
  assert.deepEqual(paths, ["/v2/me", "/v2/accounts/account%2Fid"]);
});

test("rename returns the updated account when the token can read it", async () => {
  const account = { id: "a1", name: "Renamed", role: null } satisfies Pick<RoolAccount, "id" | "name" | "role">;
  const client = new RoolClient({
    apiToken: "test-token",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/accounts/a1");
      assert.equal(init?.method, "PATCH");
      assert.deepEqual(JSON.parse(String(init?.body)), { name: account.name });
      return Response.json(account);
    },
  });
  assert.deepEqual(await client.account(account.id).rename(account.name), account);
});

test("rename accepts a 204 for a write-only token", async () => {
  const client = new RoolClient({ apiToken: "test-token", fetch: async () => new Response(null, { status: 204 }) });
  assert.equal(await client.account("a1").rename("Renamed"), undefined);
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

test("createAccount posts to accounts and returns the created account", async () => {
  const account = { id: "a1", name: "Acme", role: "admin" } satisfies Pick<RoolAccount, "id" | "name" | "role">;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/accounts");
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init?.body)), { name: account.name });
      return Response.json(account, { status: 201 });
    },
  });
  assert.deepEqual(await client.createAccount(account.name), account);
});

test("account and machine invite preview and redemption use invite routes", async () => {
  const requests: Array<{ method: string; path: string }> = [];
  const accountPreview = { accountId: "a1", accountName: "Acme", role: "member", email: null, inviterName: "Ada" };
  const accountRedemption = { accountId: "a1", role: "member", status: "joined" };
  const machinePreview = { machineId: "m1", machineName: "Lab", role: "editor", email: null, inviterName: "Ada" };
  const machineRedemption = { machineId: "m1", role: "editor", status: "joined" };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      requests.push({ method, path });
      if (path.startsWith("/v2/account-invites/")) {
        return Response.json(method === "GET" ? accountPreview : accountRedemption);
      }
      return Response.json(method === "GET" ? machinePreview : machineRedemption);
    },
  });
  assert.deepEqual(await client.invites.account.preview("tok/1"), accountPreview);
  assert.deepEqual(await client.invites.account.redeem("tok/1"), accountRedemption);
  assert.deepEqual(await client.invites.machine.preview("tok/2"), machinePreview);
  assert.deepEqual(await client.invites.machine.redeem("tok/2"), machineRedemption);
  assert.deepEqual(requests, [
    { method: "GET", path: "/v2/account-invites/tok%2F1" },
    { method: "POST", path: "/v2/account-invites/tok%2F1/redemption" },
    { method: "GET", path: "/v2/invites/tok%2F2" },
    { method: "POST", path: "/v2/invites/tok%2F2/redemption" },
  ]);
});

test("account machines list and create bind accountId", async () => {
  const requests: Array<{ method: string; path: string; body: unknown }> = [];
  const machine = { id: "m1", name: "Box", accountId: "a/1" };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, path, body });
      if (method === "GET") return Response.json({ machines: [machine] });
      return Response.json(machine, { status: 201 });
    },
  });
  assert.deepEqual(await client.account("a/1").machines.list(), [machine]);
  assert.deepEqual(
    await client.account("a/1").machines.create({ name: "Box", memoryMib: 1024, machineImageId: "img1" }),
    machine,
  );
  assert.deepEqual(requests, [
    { method: "GET", path: "/v2/accounts/a%2F1/machines", body: undefined },
    { method: "POST", path: "/v2/machines", body: { name: "Box", memoryMib: 1024, machineImageId: "img1", accountId: "a/1" } },
  ]);
});

test("account watch and providers watch scope events to their account", async () => {
  const { RoolAccountApi } = await import("../src/account.js");
  const events = new Set<(event: import("../src/events.js").RoolClientEvent) => void>();
  let accountReads = 0;
  let providerReads = 0;
  let accountData = { id: "a1", name: "First" };
  let providerData = { always: [], optional: [{ id: "p1", name: "P1", vendor: "V", whatIsSent: "x", usedFor: [], whenOff: "y", enabled: true }] };
  const putBodies: unknown[] = [];

  const api = new RoolAccountApi("a1", {
    request: async (path, init) => {
      assert.equal(path, "/v2/accounts/a1/providers/p1");
      assert.equal(init?.method, "PUT");
      putBodies.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    },
    requestJson: async <T>(path: string): Promise<T> => {
      if (path === "/v2/accounts/a1") { accountReads++; return accountData as T; }
      if (path === "/v2/accounts/a1/providers") { providerReads++; return providerData as T; }
      throw new Error(`Unexpected path: ${path}`);
    },
    subscribeEvents: (listener) => { events.add(listener); return () => { events.delete(listener); }; },
    deleted: () => {},
  });

  const emit = (event: import("../src/events.js").RoolClientEvent) => { for (const l of events) l(event); };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  const accountViews: unknown[] = [];
  const providerViews: unknown[] = [];
  const stopAccount = api.watch((v) => accountViews.push(v));
  const stopProviders = api.providers.watch((v) => providerViews.push(v));
  await settle();
  assert.equal(accountReads, 1);
  assert.equal(providerReads, 1);

  emit({ type: "account_changed", accountId: "other", timestamp: 1 });
  emit({ type: "providers_changed", accountId: "other", timestamp: 1 });
  await settle();
  assert.equal(accountReads, 1);
  assert.equal(providerReads, 1);

  accountData = { id: "a1", name: "Second" };
  emit({ type: "account_changed", accountId: "a1", timestamp: 2 });
  await settle();
  assert.equal(accountReads, 2);
  assert.equal(providerReads, 1);
  assert.deepEqual(accountViews.at(-1), { account: accountData, loading: false, error: null });

  providerData = { always: [], optional: [{ ...providerData.optional[0], enabled: false }] };
  await api.providers.setEnabled("p1", false);
  emit({ type: "providers_changed", accountId: "a1", timestamp: 3 });
  await settle();
  assert.equal(providerReads, 2);
  assert.deepEqual(putBodies, [{ enabled: false }]);
  assert.deepEqual(providerViews.at(-1), { providers: providerData, loading: false, error: null });

  stopAccount();
  stopProviders();
  assert.equal(events.size, 0);
});

test("user profile, appData and vouchers use their grouped routes", async () => {
  const requests: Array<{ method: string; path: string; body: unknown }> = [];
  const voucher = { id: "v1", code: "AAAA-BBBB" };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, path, body });
      if (path === "/v2/me/profile") return Response.json({ name: "Ada", marketingOptIn: false });
      if (path === "/v2/me/app-data") return Response.json({ theme: "dark" });
      if (path.startsWith("/v2/me/app-data/")) return new Response(null, { status: 204 });
      if (path === "/v2/me/vouchers") return Response.json({ vouchers: [voucher] });
      if (path === "/v2/vouchers/CODE") return Response.json({ holderName: "Ada", voucher: { kind: "credits", credits: 10 }, description: "10" });
      if (path === "/v2/vouchers/CODE/claim") return Response.json({ voucher: { kind: "credits", credits: 10 }, description: "10" });
      return Response.json(voucher);
    },
  });
  await client.user.profile.get();
  await client.user.profile.replace({ name: "Ada", marketingOptIn: false });
  await client.user.appData.get();
  await client.user.appData.set("k/1", 42);
  await client.user.appData.delete("k/1");
  assert.deepEqual(await client.vouchers.list(), [voucher]);
  await client.vouchers.preview("CODE");
  await client.vouchers.claim("CODE");
  await client.vouchers.update("v/1", { archived: true });
  await client.vouchers.rotateCode("v/1");
  assert.deepEqual(requests, [
    { method: "GET", path: "/v2/me/profile", body: undefined },
    { method: "PUT", path: "/v2/me/profile", body: { name: "Ada", marketingOptIn: false } },
    { method: "GET", path: "/v2/me/app-data", body: undefined },
    { method: "PUT", path: "/v2/me/app-data/k%2F1", body: { value: 42 } },
    { method: "DELETE", path: "/v2/me/app-data/k%2F1", body: undefined },
    { method: "GET", path: "/v2/me/vouchers", body: undefined },
    { method: "GET", path: "/v2/vouchers/CODE", body: undefined },
    { method: "POST", path: "/v2/vouchers/CODE/claim", body: undefined },
    { method: "PATCH", path: "/v2/me/vouchers/v%2F1", body: { archived: true } },
    { method: "POST", path: "/v2/me/vouchers/v%2F1/code", body: undefined },
  ]);
});

test("getPricing reads the pricing route, with an account or a country when one is given", async () => {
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
  await client.getPricing({ account: "acme/1" });
  await client.getPricing({ account: "acme", country: "DK" });
  assert.deepEqual(paths, [
    "/v2/pricing",
    "/v2/pricing?country=DK",
    "/v2/pricing?account=acme%2F1",
    "/v2/pricing?account=acme&country=DK",
  ]);
});
