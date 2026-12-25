import assert from "node:assert/strict";
import { test } from "node:test";
import { FileWatches, type FileDepth, type SyncReport } from "../src/file-watch.js";
import { RoolFileError, type MachineFileInfo, type MachineFilePath } from "../src/files.js";

function info(path: MachineFilePath, directory = false, etag = "v1"): MachineFileInfo {
  const base = { path, name: path.split("/").at(-1) || "Machine", etag, createdAt: "", lastModified: "" };
  return directory ? { ...base, kind: "directory" } : { ...base, kind: "file", size: 1, contentType: "text/plain" };
}
async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("condition did not become true");
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function setup(bootstrap?: () => Promise<SyncReport>) {
  const values = [info("/rool-drive", true), info("/rool-drive/notes", true), info("/rool-drive/notes/a.txt"), info("/home", true), info("/home/u/cache.txt"), info("/space", true), info("/space/notes", true), info("/space/notes/a.json")];
  const requests: { path: MachineFilePath; depth: FileDepth; signal: AbortSignal }[] = [];
  const feeds: AbortSignal[] = [];
  const waits: (number | undefined)[] = [];
  let bootstraps = 0;
  let pending: ReturnType<typeof deferred<SyncReport>> | null = null;
  let read: ((path: MachineFilePath) => Promise<MachineFileInfo[]>) | null = null;
  const watches = new FileWatches(async (path, depth, signal) => {
    requests.push({ path, depth, signal });
    if (read) return read(path);
    return values.filter(entry => entry.path === path || depth !== "0" && entry.path.startsWith(`${path}/`) && (depth === "infinity" || !entry.path.slice(path.length + 1).includes("/")));
  }, async (token, signal, wait) => {
    waits.push(wait);
    if (!token) {
      bootstraps++;
      feeds.push(signal);
      if (bootstrap) return bootstrap();
      return { status: "ok", token: `start-${bootstraps}`, updates: [] };
    }
    pending = deferred<SyncReport>();
    const request = pending;
    signal.addEventListener("abort", () => request.reject(signal.reason), { once: true });
    return request.promise;
  });
  return {
    watches, values, requests, feeds, waits,
    get bootstraps() { return bootstraps; },
    setRead(next: typeof read) { read = next; },
    async interrupt(error: Error) {
      await until(() => pending !== null);
      pending!.reject(error);
      pending = null;
    },
    async deliver(report: SyncReport) {
      await until(() => pending !== null);
      const request = pending!;
      pending = null;
      request.resolve(report);
      await until(() => pending !== null || feeds.at(-1)?.aborted === true);
    },
    watch(path: MachineFilePath, depth: FileDepth = "1") {
      let view = { entries: [] as MachineFileInfo[], loading: true, error: null as unknown, syncError: null as unknown };
      let count = 0;
      const stop = watches.watch(path, depth, (entries, loading, error, syncError) => { view = { entries, loading, error, syncError }; count++; });
      return { stop, get view() { return view; }, get count() { return count; } };
    },
  };
}

test("scopes fetch only their requested depths and share one feed", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const drive = s.watch("/rool-drive");
  const preview = s.watch("/home/u/cache.txt", "0");
  await until(() => !drive.view.loading && !preview.view.loading);
  assert.equal(s.bootstraps, 1);
  assert.deepEqual(s.requests.map(({ path, depth }) => ({ path, depth })), [
    { path: "/rool-drive", depth: "1" }, { path: "/home/u/cache.txt", depth: "0" },
  ]);
  assert.deepEqual(drive.view.entries.map(entry => entry.path), ["/rool-drive", "/rool-drive/notes"]);
  const count = drive.count;
  await s.deliver({ status: "ok", token: "next", updates: [{ path: "/home/unopened.txt", info: info("/home/unopened.txt") }] });
  assert.equal(drive.count, count);
});

test("identical scopes share snapshots, and stopping one subscriber keeps the others alive", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const first = s.watch("/rool-drive/notes");
  const second = s.watch("/rool-drive/notes");
  await until(() => !first.view.loading);
  assert.equal(s.requests.length, 1);
  first.stop(); first.stop();
  const count = first.count;
  await s.deliver({ status: "ok", token: "next", updates: [{ path: "/rool-drive/notes/a.txt", info: info("/rool-drive/notes/a.txt", false, "v2") }] });
  assert.equal(first.count, count);
  assert.equal(second.view.entries.at(-1)?.etag, "v2");
  second.stop();
  assert(s.feeds[0].aborted);
});

test("collapsing a folder preserves a separately watched preview, reopening fetches afresh", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const folder = s.watch("/rool-drive/notes");
  const file = s.watch("/rool-drive/notes/a.txt", "0");
  await until(() => !folder.view.loading && !file.view.loading);
  const count = file.count;
  folder.stop();
  assert.equal(file.count, count);
  assert.equal(file.view.entries.length, 1);
  const reopened = s.watch("/rool-drive/notes");
  await until(() => !reopened.view.loading);
  assert.equal(s.requests.filter(request => request.path === "/rool-drive/notes").length, 2);
});

test("closing before the snapshot completes aborts it and prevents late callbacks", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const held = deferred<MachineFileInfo[]>();
  s.setRead(() => held.promise);
  const folder = s.watch("/rool-drive");
  await until(() => s.requests.length === 1);
  folder.stop();
  const count = folder.count;
  assert(s.requests[0].signal.aborted);
  held.resolve([info("/rool-drive/late.txt")]);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(folder.count, count);
  assert(s.feeds[0].aborted);
});

test("deltas received during a snapshot win, including deletion and stale 404", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const held = deferred<MachineFileInfo[]>();
  s.setRead(() => held.promise);
  const file = s.watch("/rool-drive/notes/a.txt", "0");
  await until(() => s.requests.length === 1);
  await s.deliver({ status: "ok", token: "next", updates: [{ path: "/rool-drive/notes/a.txt", info: info("/rool-drive/notes/a.txt", false, "new") }] });
  held.reject(new RoolFileError(new Response(null, { status: 404 }), ""));
  await until(() => !file.view.loading);
  assert.equal(file.view.entries[0].etag, "new");
  await s.deliver({ status: "ok", token: "deleted", updates: [{ path: "/rool-drive/notes", info: null }] });
  assert.equal(file.view.entries.length, 0);
  assert.equal(file.view.error, null);
});

test("token recovery reloads only active scopes", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const drive = s.watch("/rool-drive");
  const home = s.watch("/home");
  const space = s.watch("/space", "infinity");
  await until(() => !drive.view.loading && !home.view.loading && !space.view.loading);
  home.stop();
  s.requests.length = 0;
  await s.deliver({ status: "invalid" });
  await until(() => s.bootstraps === 2 && !drive.view.loading && !space.view.loading);
  assert.deepEqual(s.requests.map(({ path, depth }) => ({ path, depth })), [
    { path: "/rool-drive", depth: "1" }, { path: "/space", depth: "infinity" },
  ]);
});

test("new folders do not trigger traversal outside explicitly recursive scopes", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const drive = s.watch("/rool-drive");
  const space = s.watch("/space", "infinity");
  await until(() => !drive.view.loading && !space.view.loading);
  s.requests.length = 0;
  const newFolder = info("/rool-drive/new", true);
  const collection = info("/space/new", true);
  s.values.push(newFolder, collection, info("/space/new/object.json"));
  await s.deliver({ status: "ok", token: "next", updates: [newFolder, collection].map(info => ({ path: info.path, info })) });
  await until(() => space.view.entries.some(entry => entry.path === "/space/new/object.json"));
  assert.deepEqual(s.requests.map(request => request.path), ["/space"]);
});

test("a directory replacement during a snapshot restarts the snapshot, not its descendants", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const held = deferred<MachineFileInfo[]>();
  s.setRead(() => held.promise);
  const folder = s.watch("/rool-drive/notes");
  await until(() => s.requests.length === 1);
  s.setRead(async () => [info("/rool-drive/notes", true), info("/rool-drive/notes/replaced.txt")]);
  await s.deliver({ status: "ok", token: "next", updates: [{ path: "/rool-drive/notes", info: info("/rool-drive/notes", true, "new") }] });
  held.resolve([info("/rool-drive/notes/a.txt")]);
  await until(() => !folder.view.loading);
  assert(s.requests[0].signal.aborted);
  assert.deepEqual(folder.view.entries.map(entry => entry.path), ["/rool-drive/notes", "/rool-drive/notes/replaced.txt"]);
  assert.deepEqual(s.requests.map(request => request.depth), ["1", "1"]);
});

test("immediate cancellation skips snapshots and a later watch gets a fresh feed", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const first = s.watch("/home");
  first.stop();
  const next = s.watch("/rool-drive");
  await until(() => !next.view.loading);
  assert.equal(s.bootstraps, 2);
  assert(s.feeds[0].aborted);
  assert.deepEqual(s.requests.map(request => request.path), ["/rool-drive"]);
});

test("interrupted sync leaves existing and newly opened snapshots usable until an empty catch-up report", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  const folder = s.watch("/rool-drive/notes");
  await until(() => !folder.view.loading);
  const interrupted = new TypeError("Load failed");
  await s.interrupt(interrupted);
  await until(() => folder.view.syncError === interrupted);
  assert.equal(folder.view.error, null);
  assert.equal(folder.view.entries.length, 2);

  const file = s.watch("/rool-drive/notes/a.txt", "0");
  await until(() => !file.view.loading);
  assert.equal(file.view.entries[0].etag, "v1");
  assert.equal(file.view.error, null);
  assert.equal(file.view.syncError, interrupted);

  await s.deliver({ status: "ok", token: "next", updates: [] });
  assert.equal(folder.view.syncError, null);
  assert.equal(file.view.syncError, null);
  assert.deepEqual(s.waits, [undefined, 30, undefined, 30]);
  assert.equal(s.requests.length, 2);
});

test("a failed bootstrap allows snapshots and a fresh cursor closes the gap", async t => {
  const interrupted = new TypeError("Load failed");
  const recovery = deferred<SyncReport>();
  const s = setup(async () => {
    if (s.bootstraps === 1) throw interrupted;
    return recovery.promise;
  });
  t.after(() => s.watches.dispose());
  const path = "/rool-drive/notes/a.txt";
  const file = s.watch(path, "0");
  await until(() => !file.view.loading);
  assert.equal(file.view.entries[0].etag, "v1");
  assert.equal(file.view.error, null);
  assert.equal(file.view.syncError, interrupted);

  const denied = new Error("unreadable");
  s.setRead(async path => {
    if (path === "/home") throw denied;
    return [info(path, false, "v2")];
  });
  const home = s.watch("/home");
  await until(() => home.view.error === denied);
  assert.equal(home.view.syncError, interrupted);
  home.stop();

  recovery.resolve({ status: "ok", token: "recovered", updates: [] });
  await until(() => file.view.syncError === null && !file.view.loading);
  assert.equal(file.view.entries[0].etag, "v2");
  assert.deepEqual(s.requests.map(request => request.path), [path, "/home", path]);
});

test("failed snapshots expose errors and retry without blocking another scope", async t => {
  const s = setup(); t.after(() => s.watches.dispose());
  let fail = true;
  s.setRead(async path => {
    if (path === "/home" && fail) throw new Error("offline");
    return [info(path, true)];
  });
  const home = s.watch("/home");
  const drive = s.watch("/rool-drive");
  await until(() => !!home.view.error && !drive.view.loading);
  assert.equal(drive.view.error, null);
  fail = false;
  await until(() => home.view.error === null && !home.view.loading);
});
