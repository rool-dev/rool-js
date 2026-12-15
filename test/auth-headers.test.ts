import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient } from "../src/client.js";

test("sends access and Rool tokens from an external token provider", async () => {
  let headers: Headers | undefined;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    getTokens: () => ({
      accessToken: "access-token",
      roolToken: "rool-token",
    }),
    fetch: async (_input, init) => {
      headers = new Headers(init?.headers);
      return Response.json({ title: "Hello", text: "World" });
    },
  });

  await client.getGreeting();

  assert.equal(headers?.get("Authorization"), "Bearer access-token");
  assert.equal(headers?.get("X-Rool-Token"), "rool-token");
});

test("reports invalidated authentication after a 401", async () => {
  let invalidations = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    getTokens: () => ({
      accessToken: "access-token",
      roolToken: "rool-token",
    }),
    onAuthInvalidated: () => {
      invalidations += 1;
    },
    fetch: async () =>
      Response.json(
        {
          type: "about:blank",
          title: "Invalid authentication",
          status: 401,
          code: "invalid_authentication",
          detail: "Sign in again",
        },
        { status: 401 },
      ),
  });

  await assert.rejects(() => client.user.get());
  assert.equal(invalidations, 1);
});

test("fetchUrl invalidates authentication only for Rool's own 401", async () => {
  let invalidations = 0;
  let response = new Response("Remote sign-in required", {
    status: 401,
    headers: { "Rool-Upstream-Response": "1" },
  });
  const client = new RoolClient({
    getAccessToken: () => "access-token",
    onAuthInvalidated: () => { invalidations++; },
    fetch: async () => response,
  });
  const machine = client.machine("machine");
  const upstream = await machine.fetchUrl("https://example.test/");
  assert.equal(upstream.status, 401);
  assert.equal(await upstream.text(), "Remote sign-in required");
  assert.equal(invalidations, 0);

  response = Response.json({ code: "invalid_authentication" }, { status: 401 });
  assert.equal((await machine.fetchUrl("https://example.test/")).status, 401);
  assert.equal(invalidations, 1);
});

test("does not report invalidated authentication after a 5xx", async () => {
  let invalidations = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    getTokens: () => ({
      accessToken: "access-token",
      roolToken: "rool-token",
    }),
    onAuthInvalidated: () => {
      invalidations += 1;
    },
    fetch: async () =>
      Response.json(
        {
          type: "about:blank",
          title: "Bad Gateway",
          status: 502,
          code: "bad_gateway",
          detail: "Try again later",
        },
        { status: 502 },
      ),
  });

  await assert.rejects(() => client.user.get());
  assert.equal(invalidations, 0);
});

test("keeps bearer-only external token providers working", async () => {
  let headers: Headers | undefined;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    getAccessToken: () => "access-token",
    fetch: async (_input, init) => {
      headers = new Headers(init?.headers);
      return Response.json({ title: "Hello", text: "World" });
    },
  });

  await client.getGreeting();

  assert.equal(headers?.get("Authorization"), "Bearer access-token");
  assert.equal(headers?.has("X-Rool-Token"), false);
});
