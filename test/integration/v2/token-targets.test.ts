// Local Firecracker smoke, no model calls. Uses the cached primary human login.
import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, type ApiTokenGrant } from "../../../src/index.js";
import { NodeAuth } from "../../../src/auth-node.js";
import { API_URL } from "./harness.js";

assert(["localhost", "127.0.0.1"].includes(new URL(API_URL).hostname), "Local API only");

test("explicit token targets, guest groups, isolation and revision round trips", { timeout: 240_000 }, async () => {
  const auth = new NodeAuth({ apiUrl: API_URL, authUrl: process.env.ROOL_TEST_AUTH_URL, profile: process.env.ROOL_TEST_AUTH_PROFILE ?? "sdk-v2-primary" });
  const human = new RoolClient({ apiUrl: API_URL, getTokens: auth.getTokens });
  const home = (await human.listAccounts()).find(a => a.home)!;
  const account = human.account(process.env.ROOL_TEST_ACCOUNT_ID ?? home.id);
  const tokenIds: string[] = [];
  const machines: string[] = [];
  try {
    const existing = await account.machines.create({ memoryMib: 512, name: "Target smoke, existing" });
    machines.push(existing.id);
    const grants: ApiTokenGrant[] = [
      { target: "account", machineId: null, actions: ["account.read", "account.machines.create"] },
      { target: "all_machines", machineId: null, actions: ["machine.read"] },
      { target: "machines_created_by_token", machineId: null, actions: ["machine.files.read", "machine.files.write", "machine.exec", "machine.delete"] },
      { target: "machine", machineId: existing.id, actions: ["machine.files.read"] },
    ];
    for (const grant of grants) {
      const actions = await account.apiTokens.getGrantableActions({ target: grant.target, ...(grant.machineId ? { machineId: grant.machineId } : {}) });
      assert(actions.length);
      assert(actions.every(a => a.id.startsWith(grant.target === "account" ? "account." : "machine.")));
    }
    const token = await account.apiTokens.create({ name: "Target smoke", grants });
    tokenIds.push(token.id);
    const client = new RoolClient({ apiUrl: API_URL, apiToken: token.token });
    const created = await client.account(account.id).machines.create({ memoryMib: 512, name: "Target smoke, created" });
    machines.push(created.id);
    const machine = client.machine(created.id);
    await client.machine(existing.id).get();
    await assert.rejects(() => client.machine(existing.id).exec({ command: "true" }), { status: 403 });
    await machine.files.write("/rool-drive/targets.txt", "targets");
    assert.equal((await machine.exec({ command: "cat /rool-drive/targets.txt" })).stdout, "targets");
    const uid = (await machine.exec({ command: "id -u" })).stdout;
    const sibling = await account.apiTokens.create({ name: "Target smoke, sibling", grants: grants.filter(g => g.target === "machines_created_by_token") });
    tokenIds.push(sibling.id);
    const siblingClient = new RoolClient({ apiUrl: API_URL, apiToken: sibling.token });
    await assert.rejects(() => siblingClient.machine(created.id).exec({ command: "true" }), { status: 403 });
    const listed = await account.apiTokens.get(token.id);
    assert.equal(listed.revision, token.revision);
    await account.apiTokens.update(token.id, { revision: listed.revision, grants: [...listed.grants].reverse().map(g => ({ ...g, actions: [...g.actions].reverse() })) });
    assert.equal((await account.apiTokens.get(token.id)).revision, token.revision);
    const reduced = grants.map(g => ({ ...g, actions: g.actions.filter(a => a !== "machine.files.write") }));
    await account.apiTokens.update(token.id, { revision: token.revision, grants: reduced });
    await assert.rejects(() => machine.files.write("/rool-drive/denied.txt", "no"), { status: 403 });
    assert.notEqual((await machine.exec({ command: "touch /rool-drive/denied.txt" })).exitCode, 0);
    assert.equal((await machine.exec({ command: "id -u" })).stdout, uid);
    await account.apiTokens.revoke(token.id, (await account.apiTokens.get(token.id)).revision);
    await assert.rejects(() => machine.get(), { status: 401 });
    await account.apiTokens.restore(token.id, (await account.apiTokens.get(token.id)).revision);
    assert.equal((await machine.exec({ command: "id -u" })).stdout, uid);
    console.log("All four targets, guest groups, sibling isolation, revisions and revocation: OK");
  } finally {
    for (const id of machines) await human.machine(id).delete();
    for (const id of tokenIds) await account.apiTokens.delete(id);
  }
});
