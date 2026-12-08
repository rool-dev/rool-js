import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, type ApiTokensView } from "../../../src/index.js";
import { NodeAuth } from "../../../src/auth-node.js";

const apiUrl = process.env.ROOL_TEST_API_URL ?? "http://localhost:1357";
if (!["localhost", "127.0.0.1"].includes(new URL(apiUrl).hostname)) throw new Error("Local API only");

test("local grant discovery and cross-client token watcher", { timeout: 30_000 }, async () => {
  const auth = new NodeAuth({ apiUrl, authUrl: process.env.ROOL_TEST_AUTH_URL, profile: process.env.ROOL_TEST_AUTH_PROFILE ?? "sdk-v2-primary" });
  const client = new RoolClient({ apiUrl, getTokens: auth.getTokens });
  const writer = new RoolClient({ apiUrl, getTokens: auth.getTokens });
  const session = await client.getSession();
  const accountId = session.accounts[0].id;
  const account = client.account(accountId);
  const actions = await account.apiTokens.getGrantableActions({ target: "account" });
  assert(actions.some(action => action.id === "account.read" && action.description));
  assert(!actions.some(action => action.id === "account.tokens.write"));
  const machine = session.machines.find(machine => machine.accountId === accountId);
  if (machine) {
    const scoped = await account.apiTokens.getGrantableActions({ target: "machine", machineId: machine.id });
    assert(scoped.length > 0);
    assert(scoped.every(action => action.id.startsWith("machine.")));
  }
  let view: ApiTokensView | undefined;
  const snapshots: ApiTokensView[] = [];
  const stop = account.apiTokens.watch(next => { view = next; snapshots.push(next); });
  async function until(predicate: () => boolean) {
    const deadline = Date.now() + 8_000;
    while (!predicate()) {
      if (view?.error) throw view.error;
      if (Date.now() > deadline) throw new Error("Token watch timed out");
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  let id: string | undefined;
  try {
    await until(() => !!view && !view.loading);
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    const created = await writer.account(accountId).apiTokens.create({ name: "SDK local watch smoke", grants: [{ target: "account" as const, machineId: null, actions: ["account.read"] }], expiresAt, useCreatorUid: true });
    id = created.id;
    assert.equal(created.expiresAt, expiresAt);
    assert.equal(created.revoked, false);
    assert.equal(created.useCreatorUid, true);
    await until(() => !!view?.tokens.some(token => token.id === id && token.expiresAt === expiresAt && token.useCreatorUid));
    await writer.account(accountId).apiTokens.update(id, { useCreatorUid: false, revision: created.revision });
    await until(() => !!view?.tokens.some(token => token.id === id && !token.useCreatorUid));
    const separateUid = await account.apiTokens.get(id);
    assert.equal(separateUid.useCreatorUid, false);
    assert.notEqual(separateUid.revision, created.revision);
    await assert.rejects(() => writer.account(accountId).apiTokens.update(id!, { useCreatorUid: true, revision: created.revision }), { status: 409, code: "token_changed" });
    await writer.account(accountId).apiTokens.update(id, { useCreatorUid: true, revision: separateUid.revision });
    await until(() => !!view?.tokens.some(token => token.id === id && token.useCreatorUid));
    await writer.account(accountId).apiTokens.rename(id, "SDK renamed");
    await until(() => !!view?.tokens.some(token => token.id === id && token.name === "SDK renamed"));
    const tokenClient = new RoolClient({ apiUrl, apiToken: created.token });
    assert.equal((await tokenClient.account(accountId).get()).role, null);
    await until(() => !!view?.tokens.some(token => token.id === id && token.lastUsedAt !== null));
    await assert.rejects(() => tokenClient.account(accountId).apiTokens.getGrantableActions({ target: "account" }), { status: 403 });
    const renamed = await writer.account(accountId).apiTokens.get(id);
    assert.equal(renamed.expiresAt, expiresAt);
    await writer.account(accountId).apiTokens.update(id, { grants: [], revision: renamed.revision });
    await until(() => !!view?.tokens.some(token => token.id === id && token.grants.length === 0));
    await assert.rejects(() => tokenClient.account(accountId).get(), { status: 403 });
    await assert.rejects(() => writer.account(accountId).apiTokens.update(id!, { grants: [], revision: renamed.revision }), { status: 409 });
    const current = await writer.account(accountId).apiTokens.get(id);
    await writer.account(accountId).apiTokens.update(id, { grants: created.grants, revision: current.revision });
    await tokenClient.account(accountId).get();
    const restored = await writer.account(accountId).apiTokens.get(id);
    assert.equal(restored.expiresAt, expiresAt);
    await writer.account(accountId).apiTokens.update(id, { expiresAt: null, revision: restored.revision });
    await until(() => !!view?.tokens.some(token => token.id === id && token.expiresAt === null));
    const neverExpires = await writer.account(accountId).apiTokens.get(id);
    assert.equal(neverExpires.expiresAt, null);
    assert.notEqual(neverExpires.revision, restored.revision);
    await assert.rejects(() => writer.account(accountId).apiTokens.update(id!, { expiresAt, revision: restored.revision }), { status: 409, code: "token_changed" });
    await assert.rejects(() => writer.account(accountId).apiTokens.update(id!, { expiresAt: "invalid", revision: neverExpires.revision }), { status: 400, code: "invalid_token_expiry" });
    await writer.account(accountId).apiTokens.update(id, { expiresAt, revision: neverExpires.revision });
    await until(() => !!view?.tokens.some(token => token.id === id && token.expiresAt === expiresAt));
    await tokenClient.account(accountId).get();
    const active = await account.apiTokens.get(id);
    await writer.account(accountId).apiTokens.revoke(id, active.revision);
    await until(() => !!view?.tokens.some(token => token.id === id && token.revoked));
    await assert.rejects(() => tokenClient.account(accountId).get(), { status: 401 });
    const revoked = await account.apiTokens.get(id);
    assert.equal(revoked.revoked, true);
    assert.deepEqual(revoked.grants, active.grants);
    assert.notEqual(revoked.revision, active.revision);
    assert((await account.apiTokens.list()).some(token => token.id === id && token.revoked));
    await assert.rejects(() => writer.account(accountId).apiTokens.restore(id!, active.revision), { status: 409, code: "token_changed" });
    await writer.account(accountId).apiTokens.restore(id, revoked.revision);
    await until(() => !!view?.tokens.some(token => token.id === id && !token.revoked));
    await tokenClient.account(accountId).get();
    const reenabled = await account.apiTokens.get(id);
    await writer.account(accountId).apiTokens.update(id, { revoked: true, grants: [], revision: reenabled.revision });
    await until(() => !!view?.tokens.some(token => token.id === id && token.revoked && token.grants.length === 0));
    await writer.account(accountId).apiTokens.delete(id);
    await until(() => !!view && !view.loading && !view.tokens.some(token => token.id === id));
    await assert.rejects(() => account.apiTokens.get(id!), { status: 404 });
    for (const snapshot of snapshots) for (const token of snapshot.tokens) {
      assert(!("secret" in token));
      assert(!("token" in token));
    }
  } finally {
    stop();
    if (id) await writer.account(accountId).apiTokens.delete(id);
  }
});
