import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, type MachineFilePath } from "../../../src/index.js";
import { NodeAuth } from "../../../src/auth-node.js";
import { waitForFileTree, observeDirectory } from "./harness.js";

const apiUrl = process.env.ROOL_TEST_API_URL ?? "http://localhost:1357";
if (!["localhost", "127.0.0.1"].includes(new URL(apiUrl).hostname)) throw new Error("Local API only");

test("API DAV homes preserve identity permissions, hidden contents and live sync", { timeout: 180_000 }, async () => {
  const auth = new NodeAuth({ apiUrl, authUrl: process.env.ROOL_TEST_AUTH_URL, profile: process.env.ROOL_TEST_AUTH_PROFILE ?? "sdk-v2-primary" });
  const human = new RoolClient({ apiUrl, getTokens: auth.getTokens });
  const peerAuth = new NodeAuth({ apiUrl, authUrl: process.env.ROOL_TEST_AUTH_URL, profile: process.env.ROOL_TEST_MEMBER_AUTH_PROFILE ?? "sdk-v2-member" });
  const peerClient = new RoolClient({ apiUrl, getTokens: peerAuth.getTokens });
  assert.notEqual((await human.getUser()).id, (await peerClient.getUser()).id, "home isolation needs two different users");
  const created = await human.createMachine({ name: `SDK home smoke ${Date.now()}` });
  const machine = human.machine(created.id);
  const peer = peerClient.machine(created.id);
  const stops: (() => void)[] = [];
  try {
    const invite = await machine.invites.create({ role: "editor", expiresInDays: 1, maxUses: 1 });
    const inviteToken = new URL(invite.url).pathname.split("/").at(-1);
    assert(inviteToken, "created invite URL should contain its token");
    await peerClient.redeemInvite(inviteToken);
    const homes = await machine.files.list("/home");
    const peerHomes = await peer.files.list("/home");
    assert.equal(homes.length, 1);
    assert.equal(peerHomes.length, 1);
    const home = homes[0].path;
    const peerHome = peerHomes[0].path;
    assert.notEqual(home, peerHome);
    assert.equal(homes[0].access.currentUser.write, true);
    assert.deepEqual((await machine.files.stat("/home")).access.currentUser, { read: true, write: false });
    assert.equal((await machine.files.list()).find(info => info.path === "/home")?.access.currentUser.write, false);

    const dav = `${apiUrl}/v2/machines/${created.id}/dav`;
    const raw = async (method: string, body?: string, prefer?: string) => {
      const response = await fetch(dav, { method, body, headers: {
        Authorization: `Bearer ${await auth.getAccessToken()}`, Depth: "infinity",
        "Content-Type": "application/xml", ...(prefer ? { Prefer: prefer } : {}),
      } });
      const text = await response.text();
      assert.equal(response.status, 207, text);
      return text;
    };
    const syncBody = (token?: string) => `<d:sync-collection xmlns:d="DAV:">${token ? `<d:sync-token>${token}</d:sync-token>` : ""}<d:sync-level>infinite</d:sync-level><d:prop><d:displayname/></d:prop></d:sync-collection>`;
    const oldSnapshot = await raw("REPORT", syncBody());
    assert(!oldSnapshot.includes("/dav/home"), "legacy snapshot gained an unsupported root");
    const oldToken = /<d:sync-token>([^<]+)<\/d:sync-token>/.exec(oldSnapshot)?.[1];
    assert(oldToken);

    const cache: MachineFilePath = `${home}/.cache/.nested/file.txt`;
    const secret: MachineFilePath = `${peerHome}/.cache/private.txt`;
    const bytes = new Uint8Array(2 * 1024 * 1024).fill(42);
    await machine.files.write(cache, bytes, { createParents: true });
    await peer.files.write(secret, "private", { createParents: true });
    assert((await machine.files.list(home, { recursive: true })).some(info => info.path === cache));
    assert((await machine.files.list(`${home}/.cache/.nested`)).some(info => info.path === cache));
    assert.equal((await machine.files.options(home)).maxUploadBytes, null);
    assert.deepEqual(new Uint8Array(await (await machine.files.read(cache, { range: { start: 7, end: 15 } })).arrayBuffer()), bytes.slice(7, 16));
    const batch = await machine.files.readMultiple([cache]);
    assert.equal(batch[0].ok, true);
    if (batch[0].ok) assert.deepEqual(batch[0].body, bytes);
    for (const path of [peerHome, secret]) {
      await assert.rejects(() => machine.files.stat(path), { status: 404 });
    }
    await assert.rejects(() => machine.files.read(secret), { status: 404 });
    await assert.rejects(() => machine.files.write(secret, "denied"), { status: 403 });
    assert.equal(await (await peer.files.read(secret)).text(), "private");

    const view = observeDirectory(machine.files, "/home", { recursive: true });
    const peerView = observeDirectory(peer.files, "/home", { recursive: true });
    const drive = observeDirectory(machine.files, "/rool-drive");
    stops.push(view.stop, peerView.stop, drive.stop);
    await waitForFileTree(machine.files, () => !view.current.loading && !peerView.current.loading && !drive.current.loading);
    assert(view.get(cache));
    assert(!view.get(peerHome));
    assert(!peerView.get(home));
    assert(peerView.get(secret));
    const changed = await machine.exec({ command: `printf changed > '${cache}'` });
    assert.equal(changed.exitCode, 0, changed.stderr);
    await waitForFileTree(machine.files, () => {
      const info = view.get(cache);
      return info?.kind === "file" && info.size === 7;
    });
    const peerChanged = await peer.exec({ command: `rm '${secret}'` });
    assert.equal(peerChanged.exitCode, 0, peerChanged.stderr);
    await waitForFileTree(peer.files, () => !peerView.get(secret));
    const marker: MachineFilePath = "/rool-drive/home-sync-marker";
    await machine.files.write(marker, "marker");
    await waitForFileTree(machine.files, () => !!drive.get(marker));
    const legacyDelta = await raw("REPORT", syncBody(oldToken));
    assert(!legacyDelta.includes("/dav/home"), "legacy incremental sync gained home events");
    assert(legacyDelta.includes("home-sync-marker"));
    const delta = await raw("REPORT", syncBody(oldToken), "rool-include-home");
    assert(delta.includes("/dav/home/"));
    assert(!delta.includes(peerHome), "private home events leaked to another identity");

    await machine.files.copy(cache, "/rool-drive/from-home");
    await machine.files.move("/rool-drive/from-home", `${home}/moved.txt`);
    assert.equal(await (await machine.files.read(`${home}/moved.txt`)).text(), "changed");
    await assert.rejects(() => machine.files.delete(home), { status: 405 });
    await assert.rejects(() => machine.files.move(home, "/rool-drive/moved-home"), { status: 405 });
    for (const transfer of [machine.files.copy.bind(machine.files), machine.files.move.bind(machine.files)]) {
      await assert.rejects(() => transfer(`${home}/.cache`, home), { status: 405 });
    }
    assert.equal(await (await machine.files.read(cache)).text(), "changed", "refused home mutation damaged its contents");
    await machine.files.delete(`${home}/.cache`);
    await waitForFileTree(machine.files, () => !view.get(cache));
    assert.equal((await machine.files.stat(home)).kind, "directory");
    console.log("Home CRUD, hidden snapshots, identity isolation, sync and legacy compatibility: OK");
  } finally {
    for (const stop of stops) stop();
    await machine.delete();
  }
});
