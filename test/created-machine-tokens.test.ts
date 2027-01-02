import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, type ApiTokenGrant, type MachineCreationResult } from "../src/index.js";

test("grants and discovery send explicit targets", async () => {
  const grants: ApiTokenGrant[] = [
    { target: "account" as const, machineId: null, actions: ["account.machines.create"] },
    { target: "machines_created_by_token", machineId: null, actions: ["machine.read", "machine.delete"] },
  ];
  const calls: { url: string; body: unknown }[] = [];
  const client = new RoolClient({ fetch: async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (init?.method === "PATCH") return new Response(null, { status: 204 });
    if (String(url).includes("grantable-actions")) return Response.json({ actions: [{ id: "machine.read", description: "Read" }] });
    return Response.json({ id: "token", grants });
  } });
  const api = client.account("company").apiTokens;
  assert.deepEqual((await api.create({ name: "CI", grants })).grants, grants);
  assert.deepEqual(calls.at(-1)?.body, { name: "CI", grants });
  await api.update("token", { grants, revision: "12345678" });
  assert.deepEqual(calls.at(-1)?.body, { grants, revision: "12345678" });
  await api.getGrantableActions({ target: "machines_created_by_token" });
  assert(calls.at(-1)?.url.endsWith("/grantable-actions?target=machines_created_by_token"));
  await api.getGrantableActions({ machineId: "machine", target: "machine" });
  assert(calls.at(-1)?.url.endsWith("/grantable-actions?machineId=machine&target=machine"));
});

test("token machine creation sends account and image and accepts an ID-only response", async () => {
  const client = new RoolClient({ apiToken: "ci.secret", fetch: async (url, init) => {
    assert(String(url).endsWith("/v2/machines"));
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer ci.secret");
    assert.deepEqual(JSON.parse(String(init?.body)), { memoryMib: 512, name: "CI", accountId: "company", machineImageId: "image" });
    return Response.json({ id: "created" }, { status: 201 });
  } });
  const result: MachineCreationResult = await client.account("company").machines.create({ memoryMib: 512, name: "CI", machineImageId: "image" });
  assert.deepEqual(result, { id: "created" });
});
