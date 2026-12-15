import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, RoolProblem, type ApiToken, type CreateApiToken } from "../src/index.js";

const token: ApiToken = {
  id: "roolapi_one",
  name: "CI",
  createdByUserId: null,
  createdAt: "2026-06-01T00:00:00.000Z",
  lastUsedAt: null,
  expiresAt: null,
  revoked: false,
  useCreatorUid: false,
  revision: "revision",
  grants: [{ target: "machine" as const, machineId: "machine", actions: ["machine.exec"] }],
};

test("account API tokens use collection and item routes without caching secrets", async () => {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const created = { ...token, secret: "secret", token: "roolapi_one.secret" };
  const client = new RoolClient({
    apiUrl: "https://api.example",
    getTokens: () => ({ accessToken: "human", roolToken: "session" }),
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("Authorization"), "Bearer human");
      assert.equal(headers.get("X-Rool-Token"), "session");
      const method = init?.method ?? "GET";
      if (init?.body) assert.equal(headers.get("Content-Type"), "application/json");
      calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (method === "PATCH" || method === "DELETE") return new Response(null, { status: 204 });
      if (method === "POST") return Response.json(created, { status: 201 });
      return Response.json(String(url).endsWith("/api-tokens") ? { tokens: [token] } : token);
    },
  });
  const api = client.account("account/one").apiTokens;
  const input: CreateApiToken = { name: token.name, grants: token.grants };
  assert.deepEqual(await api.create(input), created);
  assert.deepEqual(await api.list(), [token]);
  assert.deepEqual(await api.get("token/one"), token);
  assert.equal(await api.rename("token/one", "New name"), undefined);
  assert.equal(await api.update("token/one", { grants: [], revision: token.revision }), undefined);
  assert.equal(await api.revoke("token/one", token.revision), undefined);
  assert.equal(await api.restore("token/one", "revoked"), undefined);
  assert.equal(await api.delete("token/one"), undefined);
  const path = "https://api.example/v2/accounts/account%2Fone/api-tokens";
  assert.deepEqual(calls, [
    { url: path, method: "POST", body: input },
    { url: path, method: "GET", body: null },
    { url: `${path}/token%2Fone`, method: "GET", body: null },
    { url: `${path}/token%2Fone`, method: "PATCH", body: { name: "New name" } },
    { url: `${path}/token%2Fone`, method: "PATCH", body: { grants: [], revision: token.revision } },
    { url: `${path}/token%2Fone`, method: "PATCH", body: { revoked: true, revision: token.revision } },
    { url: `${path}/token%2Fone`, method: "PATCH", body: { revoked: false, revision: "revoked" } },
    { url: `${path}/token%2Fone`, method: "DELETE", body: null },
  ]);
  assert.throws(() => api.get(""), /tokenId/);
  await assert.rejects(api.rename("", "name"), /tokenId/);
  await assert.rejects(api.revoke("", token.revision), /tokenId/);
  await assert.rejects(api.restore("", token.revision), /tokenId/);
  await assert.rejects(api.delete(""), /tokenId/);
  assert.equal(calls.length, 8);
});

test("token expiry preserves timestamps, explicit null and omission", async () => {
  const calls: { method: string; body: unknown }[] = [];
  const expiresAt = "2099-06-01T00:00:00.000Z";
  const expiring = { ...token, expiresAt };
  const client = new RoolClient({
    fetch: async (url, init) => {
      const method = init?.method ?? "GET";
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (method === "PATCH") return new Response(null, { status: 204 });
      if (method === "POST") {
        const input = JSON.parse(String(init?.body));
        return Response.json({ ...token, expiresAt: input.expiresAt ?? null, secret: "secret", token: "token.secret" }, { status: 201 });
      }
      return Response.json(String(url).endsWith("/api-tokens") ? { tokens: [expiring] } : expiring);
    },
  });
  const api = client.account("account").apiTokens;
  const input: CreateApiToken = { name: token.name, grants: token.grants };
  for (const expiry of [{ expiresAt }, { expiresAt: null }, {}]) {
    const created = await api.create({ ...input, ...expiry });
    assert.equal(created.expiresAt, "expiresAt" in expiry ? expiry.expiresAt : null);
    assert.deepEqual(calls.at(-1), { method: "POST", body: { ...input, ...expiry } });
    const update = { name: "Updated", revision: token.revision, ...expiry };
    assert.equal(await api.update(token.id, update), undefined);
    assert.deepEqual(calls.at(-1), { method: "PATCH", body: update });
  }
  assert.equal(await api.update(token.id, { expiresAt, revision: token.revision }), undefined);
  assert.deepEqual(calls.at(-1), { method: "PATCH", body: { expiresAt, revision: token.revision } });
  assert.deepEqual(await api.get(token.id), expiring);
  assert.deepEqual(await api.list(), [expiring]);
});

test("token creator UID preserves true, false and omission", async () => {
  const calls: { method: string; body: unknown }[] = [];
  const shared = { ...token, useCreatorUid: true };
  const client = new RoolClient({
    fetch: async (url, init) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, body });
      if (method === "PATCH") return new Response(null, { status: 204 });
      if (method === "POST") return Response.json({ ...token, useCreatorUid: body.useCreatorUid ?? false, secret: "secret", token: "token.secret" }, { status: 201 });
      return Response.json(String(url).endsWith("/api-tokens") ? { tokens: [shared] } : shared);
    },
  });
  const api = client.account("account").apiTokens;
  for (const identity of [{ useCreatorUid: true }, { useCreatorUid: false }, {}]) {
    const input: CreateApiToken = { name: token.name, grants: token.grants, ...identity };
    const created = await api.create(input);
    assert.equal(created.useCreatorUid, identity.useCreatorUid ?? false);
    assert.deepEqual(calls.at(-1), { method: "POST", body: input });
    const update = { name: "Updated", revision: token.revision, ...identity };
    assert.equal(await api.update(token.id, update), undefined);
    assert.deepEqual(calls.at(-1), { method: "PATCH", body: update });
  }
  assert.equal((await api.get(token.id)).useCreatorUid, true);
  assert.equal((await api.list())[0].useCreatorUid, true);
});

test("token revocation preserves metadata and supports combined updates", async () => {
  const calls: unknown[] = [];
  const revoked = { ...token, revoked: true, revision: "revoked" };
  const client = new RoolClient({
    fetch: async (url, init) => {
      if (init?.method === "PATCH") {
        calls.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 204 });
      }
      return Response.json(String(url).endsWith("/api-tokens") ? { tokens: [revoked] } : revoked);
    },
  });
  const api = client.account("account").apiTokens;
  assert.deepEqual(await api.get(token.id), revoked);
  assert.deepEqual(await api.list(), [revoked]);
  for (const value of [true, false]) {
    const input = { revoked: value, name: "Updated", grants: [], expiresAt: null, revision: revoked.revision };
    assert.equal(await api.update(token.id, input), undefined);
    assert.deepEqual(calls.at(-1), input);
  }
});

test("token revocation failures preserve server problems without retries", async () => {
  for (const [status, code] of [[400, "invalid_api_token"], [409, "token_changed"], [403, "forbidden"], [404, "not_found"]] as const) {
    let calls = 0;
    const client = new RoolClient({
      fetch: async () => {
        calls++;
        return Response.json({ type: "about:blank", title: "Rejected", status, code }, { status });
      },
    });
    const api = client.account("account").apiTokens;
    for (const operation of [
      () => api.revoke(token.id, token.revision),
      () => api.restore(token.id, token.revision),
      () => api.update(token.id, { revoked: false, grants: [], revision: token.revision }),
    ]) {
      await assert.rejects(operation, (error: unknown) => error instanceof RoolProblem && error.status === status && error.code === code);
    }
    assert.equal(calls, 3);
  }
});

test("token expiry validation and revision conflicts preserve server problems", async () => {
  for (const [status, code] of [[400, "invalid_token_expiry"], [409, "token_changed"]] as const) {
    const client = new RoolClient({
      fetch: async () => Response.json({
        type: "about:blank", title: "Token rejected", status, code, detail: "Rejected",
      }, { status }),
    });
    const api = client.account("account").apiTokens;
    const operations = [() => api.update(token.id, { expiresAt: null, revision: token.revision })];
    if (status === 400) operations.push(async () => { await api.create({ name: "CI", grants: [], expiresAt: "invalid" }); });
    for (const operation of operations) {
      await assert.rejects(operation, (error: unknown) => error instanceof RoolProblem && error.status === status && error.code === code);
    }
  }
});

test("token management preserves server problems on every operation", async () => {
  const client = new RoolClient({
    fetch: async () => Response.json({
      type: "about:blank", title: "Forbidden", status: 403,
      code: "forbidden", detail: "Human session required",
    }, { status: 403 }),
  });
  const api = client.account("account").apiTokens;
  for (const operation of [
    () => api.list(), () => api.get("token"),
    () => api.create({ name: "CI", grants: [] }),
    () => api.rename("token", "CI"), () => api.delete("token"),
    () => api.revoke("token", token.revision), () => api.restore("token", token.revision),
    () => api.update("token", { expiresAt: null, revision: token.revision }),
  ]) {
    await assert.rejects(operation, (error: unknown) => error instanceof RoolProblem && error.status === 403 && error.code === "forbidden");
  }
});

test("API token authentication sends only a Bearer token", async () => {
  const client = new RoolClient({
    apiToken: "roolapi_one.secret.with.dots",
    fetch: async (_url, init) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("Authorization"), "Bearer roolapi_one.secret.with.dots");
      assert.equal(headers.has("X-Rool-Token"), false);
      return Response.json({});
    },
  });
  await client.machine("machine").get();
});

test("API tokens cannot be combined with session authentication or be empty", () => {
  assert.throws(() => new RoolClient({ apiToken: "token", getTokens: () => undefined }), /cannot be used together/);
  assert.throws(() => new RoolClient({ apiToken: "token", getAccessToken: () => "human" }), /cannot be used together/);
  for (const apiToken of ["", "  "]) assert.throws(() => new RoolClient({ apiToken }), /must not be empty/);
});

test("API token rejection invalidates authentication, permission denial does not", async () => {
  for (const status of [401, 403]) {
    let invalidations = 0;
    const client = new RoolClient({
      apiToken: "roolapi_one.secret",
      onAuthInvalidated: () => { invalidations++; },
      fetch: async () => Response.json({
        type: "about:blank", title: "Rejected", status, code: "rejected", detail: "Rejected",
      }, { status }),
    });
    await assert.rejects(() => client.machine("machine").get(), RoolProblem);
    assert.equal(invalidations, status === 401 ? 1 : 0);
  }
});
