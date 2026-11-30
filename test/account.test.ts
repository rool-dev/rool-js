import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient } from "../src/index.js";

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
