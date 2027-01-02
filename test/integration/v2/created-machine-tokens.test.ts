// Local Firecracker smoke. Makes two small paid model calls and a public DeepWiki MCP call.
// ROOL_TEST_AUTH_URL / ROOL_TEST_AUTH_PROFILE select a cached human login.
// Optional ROOL_TEST_ACCOUNT_ID and ROOL_TEST_MACHINE_IMAGE_ID select disposable local fixtures.
import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, type ApiTokenGrant, type CreatedApiToken } from "../../../src/index.js";
import { NodeAuth } from "../../../src/auth-node.js";

const apiUrl = process.env.ROOL_TEST_API_URL ?? "http://localhost:1357";
assert(["localhost", "127.0.0.1"].includes(new URL(apiUrl).hostname), "Local API only");

test("CI creation, split dashboard credentials and non-member drive/MCP access", { timeout: 600_000 }, async () => {
  const auth = new NodeAuth({ apiUrl, authUrl: process.env.ROOL_TEST_AUTH_URL, profile: process.env.ROOL_TEST_AUTH_PROFILE ?? "sdk-v2-primary" });
  const human = new RoolClient({ apiUrl, getTokens: auth.getTokens });
  const accountId = process.env.ROOL_TEST_ACCOUNT_ID ?? (await human.listAccounts()).find(a => a.home)!.id;
  const account = human.account(accountId);
  const tokenIds: string[] = [];
  const machines = new Set<string>();
  let providerId: string | undefined;
  const issue = async (name: string, grants: ApiTokenGrant[], useCreatorUid = false) => {
    const token = await account.apiTokens.create({ name, grants, useCreatorUid });
    tokenIds.push(token.id);
    return token;
  };
  const clientFor = (token: CreatedApiToken) => new RoolClient({ apiUrl, apiToken: token.token });
  const deny = async (token: CreatedApiToken, machineId: string, suffix: string, body: unknown) => {
    const response = await fetch(`${apiUrl}/v2/machines/${machineId}/${suffix}`, {
      method: "POST", headers: { authorization: `Bearer ${token.token}`, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 403, await response.text());
  };
  const run = async (client: RoolClient, machineId: string, name: string) => {
    const machine = client.machine(machineId);
    const agent = await machine.agent("rool");
    const conversation = await agent.createConversation({ name });
    const catalog = await machine.getModels();
    assert(catalog.models.length > 0);
    const model = catalog.models.find(m => m.id === catalog.default) ?? catalog.models[0];
    await conversation.prompt("Without tools, reply with the single word READY.", { model: model.id, effort: model.efforts[0].id });
    assert.equal(await conversation.follow(), true);
    const turns = await conversation.listTurns();
    assert(turns.some(t => t.role === "assistant"), "Expected a completed model response");
    return conversation;
  };
  try {
    const grants: ApiTokenGrant[] = [
      { target: "account" as const, machineId: null, actions: ["account.machines.create"] },
      { target: "machines_created_by_token", machineId: null, actions: [
        "machine.read", "machine.files.read", "machine.files.write", "machine.exec",
        "machine.agents.read", "machine.agents.write", "machine.ai.run", "machine.delete",
      ] },
    ];
    const actions = await account.apiTokens.getGrantableActions({ target: "machines_created_by_token" });
    assert(actions.some(a => a.id === "machine.delete"));
    assert(actions.every(a => a.id.startsWith("machine.")));
    const token = await issue("CI smoke", grants);
    const ci = clientFor(token);
    const created = await ci.account(accountId).machines.create({ memoryMib: 512, name: "CI smoke", machineImageId: process.env.ROOL_TEST_MACHINE_IMAGE_ID });
    machines.add(created.id);
    const machine = ci.machine(created.id);
    assert.equal((await machine.get()).role, null);
    if (process.env.ROOL_TEST_MACHINE_IMAGE_ID) assert.equal((await machine.get()).machineImage?.id, process.env.ROOL_TEST_MACHINE_IMAGE_ID);
    assert.equal((await account.apiTokens.get(token.id)).revision, token.revision);
    await machine.files.write("/rool-drive/ci.txt", "CI payload");
    assert.equal(await (await machine.files.read("/rool-drive/ci.txt")).text(), "CI payload");
    assert.equal((await machine.exec({ command: "cat /rool-drive/ci.txt" })).stdout, "CI payload");
    if (process.env.ROOL_TEST_IMAGE_MARKER) {
      const marker = await machine.exec({ command: "cat /etc/token-smoke-marker" });
      assert.equal(marker.exitCode, 0, marker.stderr);
      assert.equal(marker.stdout, process.env.ROOL_TEST_IMAGE_MARKER);
    }
    await run(ci, created.id, "CI prompt");
    const sibling = await issue("Other CI", grants);
    await assert.rejects(() => clientFor(sibling).machine(created.id).get(), { status: 403 });
    await deny(token, created.id, "duplicate", { name: "Denied copy" });
    const uid = (await machine.exec({ command: "id -u" })).stdout;
    await account.apiTokens.update(token.id, { revision: token.revision, grants: grants.map(g => ({ ...g, actions: g.actions.filter(a => a !== "machine.files.write") })) });
    await assert.rejects(() => machine.files.write("/rool-drive/ci.txt", "Denied"), { status: 403 });
    assert.notEqual((await machine.exec({ command: "touch /rool-drive/denied.txt" })).exitCode, 0);
    assert.equal(await (await machine.files.read("/rool-drive/ci.txt")).text(), "CI payload");
    await account.apiTokens.update(token.id, { revision: (await account.apiTokens.get(token.id)).revision, grants });
    assert.equal((await machine.exec({ command: "id -u" })).stdout, uid);
    await account.apiTokens.revoke(token.id, (await account.apiTokens.get(token.id)).revision);
    await assert.rejects(() => machine.get(), { status: 401 });
    await account.apiTokens.restore(token.id, (await account.apiTokens.get(token.id)).revision);
    assert.equal((await machine.exec({ command: "id -u" })).stdout, uid);
    console.log("CI image, own UID, files, prompt, isolation and live grant reductions: OK");

    const dashboard = await account.machines.create({ memoryMib: 512, name: "Dashboard smoke" });
    machines.add(dashboard.id);
    const personal = human.machine(dashboard.id);
    await assert.rejects(() => ci.machine(dashboard.id).delete(), { status: 403 });
    await machine.delete();
    machines.delete(created.id);
    assert.equal((await account.apiTokens.get(token.id)).revision, token.revision);
    const provisioner = await issue("Create only", [grants[0]]);
    const minimal = await clientFor(provisioner).account(accountId).machines.create({ memoryMib: 512, name: "No summary" });
    machines.add(minimal.id);
    assert.deepEqual(Object.keys(minimal), ["id"]);
    await human.machine(minimal.id).delete();
    machines.delete(minimal.id);
    console.log("CI cleanup, unrelated-machine denial and create-only response: OK");

    const upload = await issue("Article upload", [{ target: "machine" as const, machineId: dashboard.id, actions: ["machine.files.read", "machine.files.write"] }]);
    const uploader = clientFor(upload).machine(dashboard.id);
    await uploader.files.write("/rool-drive/articles.txt", "Company news");
    await deny(upload, dashboard.id, "agents/rool/conversations/forbidden/run", { text: "Denied" });
    await assert.rejects(() => uploader.exec({ command: "true" }), { status: 403 });
    const messaging = await issue("Messaging", [{ target: "machine" as const, machineId: dashboard.id, actions: ["machine.read", "machine.agents.read", "machine.agents.write", "machine.ai.run"] }], true);
    const messenger = clientFor(messaging);
    await run(messenger, dashboard.id, "Messaging prompt");
    await assert.rejects(() => messenger.machine(dashboard.id).files.write("/rool-drive/denied.txt", "Denied"), { status: 403 });
    await assert.rejects(() => messenger.machine(dashboard.id).exec({ command: "true" }), { status: 403 });
    console.log("Upload-only and creator-UID messaging with no direct file writes: OK");

    const provider = await account.mcpProviders.create({ name: "Smoke DeepWiki", defaultConnectionName: "smoke-deepwiki", url: "https://mcp.deepwiki.com/mcp", authentication: { type: "none" } });
    providerId = provider.id;
    await personal.mcpProviders.connect(provider.id);
    const driveToken = await issue("Drive reader", [{ target: "machine" as const, machineId: dashboard.id, actions: ["machine.files.read"] }]);
    const mcpToken = await issue("MCP worker", [{ target: "machine" as const, machineId: dashboard.id, actions: ["machine.read", "machine.files.read", "machine.files.write", "machine.exec", "machine.connections.read", "machine.connections.use"] }]);
    const user = await human.user.get();
    await personal.members.remove(user.id);
    const reader = clientFor(driveToken).machine(dashboard.id);
    assert.equal(await (await reader.files.read("/rool-drive/articles.txt")).text(), "Company news");
    await assert.rejects(() => reader.files.write("/rool-drive/articles.txt", "Denied"), { status: 403 });
    await assert.rejects(() => reader.exec({ command: "true" }), { status: 403 });
    await deny(driveToken, dashboard.id, "agents/rool/conversations/forbidden/run", { text: "Denied" });
    const worker = clientFor(mcpToken).machine(dashboard.id);
    await worker.files.write("/rool-drive/mcp.txt", "MCP worker");
    assert.equal(await (await worker.files.read("/rool-drive/mcp.txt")).text(), "MCP worker");
    const result = await worker.exec({ command: `rool-mcp call smoke-deepwiki read_wiki_structure '{"repoName":"modelcontextprotocol/typescript-sdk"}'`, timeoutMs: 120000 });
    assert.equal(result.exitCode, 0, result.stderr);
    assert(result.stdout.length > 20);
    console.log("Non-member drive RO and configured MCP call with separate token identity: OK");
    await account.apiTokens.revoke(mcpToken.id, (await account.apiTokens.get(mcpToken.id)).revision);
    await assert.rejects(() => worker.get(), { status: 401 });
    await account.apiTokens.restore(mcpToken.id, (await account.apiTokens.get(mcpToken.id)).revision);
    assert.equal((await worker.get()).id, dashboard.id);
    console.log("Revocation and restoration: OK");
  } finally {
    for (const id of machines) await human.machine(id).delete();
    for (const id of tokenIds) await account.apiTokens.delete(id);
    if (providerId) await account.mcpProviders.remove(providerId);
  }
});
