import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, type MachineDirectoryView, type MachineFilePath, type MachineFileView } from "../src/index.js";

const prefix = "/v2/machines/machine/dav";
const home: MachineFilePath = "/home/u10000";
const cache: MachineFilePath = `${home}/.cache/file with spaces.txt`;

function entry(path: MachineFilePath, directory = false, etag = "v1"): string {
  const href = `${prefix}${path.split("/").map(encodeURIComponent).join("/")}`;
  return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>
<d:displayname>${path.split("/").at(-1) || "Machine"}</d:displayname><d:getetag>${etag}</d:getetag>
<d:creationdate>2026-11-30T00:00:00Z</d:creationdate><d:getlastmodified>Mon, 30 Nov 2026 00:00:00 GMT</d:getlastmodified>
<d:resourcetype>${directory ? "<d:collection/>" : ""}</d:resourcetype><d:getcontentlength>5</d:getcontentlength><d:getcontenttype>text/plain</d:getcontenttype>
</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
}

function listing(entries: string, token?: string): Response {
  return new Response(`<d:multistatus xmlns:d="DAV:" xmlns:r="urn:rool:dav">${entries}${token ? `<d:sync-token>${token}</d:sync-token>` : ""}</d:multistatus>`, { status: 207 });
}

test("home paths work for listings, reads, writes, transfers and deletion", async () => {
  const requests: Array<{ path: string; method: string; headers: Headers }> = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      requests.push({ path, method, headers });
      if (method === "PROPFIND") {
        if (path === prefix) return listing(entry("/home", true));
        if (path === `${prefix}/home`) return listing(entry("/home", true) + entry(home, true));
        return listing(entry(cache));
      }
      if (method === "PUT") {
        const response = listing(entry(cache));
        return new Response(await response.text(), { status: 201 });
      }
      if (method === "GET") return new Response("cache");
      return new Response(null, { status: method === "COPY" || method === "MOVE" || method === "MKCOL" ? 201 : 204 });
    },
  });
  const files = client.machine("machine").files;
  assert.deepEqual((await files.list()).map(info => info.path), ["/home"]);
  assert.equal(requests.at(-1)?.headers.get("Prefer"), "rool-include-home");
  assert.deepEqual((await files.list("/home")).map(info => info.path), [home]);
  assert.equal(requests.at(-1)?.headers.has("Prefer"), false);
  assert.equal((await files.list(`${home}/.cache`))[0].path, cache);
  assert.equal((await files.stat(cache)).path, cache);
  assert.equal(await (await files.read(cache)).text(), "cache");
  assert.equal((await files.write(cache, "cache", { createParents: true })).path, cache);
  await files.createDirectory(`${home}/new`);
  await files.copy(cache, "/rool-drive/copy");
  assert.equal(requests.at(-1)?.headers.get("Destination"), `${prefix}/rool-drive/copy`);
  await files.move("/rool-drive/copy", `${home}/moved`);
  assert.equal(requests.at(-1)?.headers.get("Destination"), `${prefix}${home}/moved`);
  await files.delete(cache);
  assert.equal(requests.at(-1)?.path, `${prefix}/home/u10000/.cache/file%20with%20spaces.txt`);
  for (const invalid of ["", "relative/file", "/home/u10000/../secret", "/foo//bar", "/foo/./bar", "/foo/\0bar"]) {
    assert.throws(() => files.href(invalid as MachineFilePath));
  }
});

test("machine paths are independent of exposed roots, including the namespace root", async () => {
  const requests: string[] = [];
  const client = new RoolClient({
    fetch: async (input, init) => {
      requests.push(new URL(String(input)).pathname);
      if (init?.method === "REPORT") {
        if (!String(init.body).includes("initial")) return listing(entry("/", true) + entry("/foo", true), "initial");
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
        });
      }
      if (init?.method === "PROPFIND") return new URL(String(input)).pathname === `${prefix}/foo`
        ? listing(entry("/foo", true) + entry("/foo/bar.pdf"))
        : listing(entry("/", true) + entry("/foo", true));
      return new Response("pdf");
    },
  });
  const files = client.machine("machine").files;
  assert.equal(files.href("/"), prefix);
  assert.equal(files.href("/foo/bar.pdf"), `${prefix}/foo/bar.pdf`);
  assert.equal(files.href("/other/a #%.txt"), `${prefix}/other/a%20%23%25.txt`);
  assert.deepEqual((await files.list("/")).map(info => info.path), ["/foo"]);
  assert.deepEqual((await files.list()).map(info => info.path), ["/foo"]);
  assert.equal((await files.stat("/")).path, "/");
  assert.equal(await (await files.read("/foo/bar.pdf")).text(), "pdf");
  assert.equal(requests.at(-1), `${prefix}/foo/bar.pdf`);
  let stop = () => {};
  try {
    const entries = await new Promise<readonly import("../src/index.js").MachineFileInfo[]>(resolve => {
      stop = files.watchDirectory("/foo", view => { if (!view.loading && !view.error) resolve(view.entries); });
    });
    assert.deepEqual(entries.map(info => info.path), ["/foo/bar.pdf"]);
  } finally {
    stop();
  }
});

test("unknown roots are accepted but malformed and foreign-machine hrefs are rejected", async () => {
  for (const href of ["/v2/machines/other/dav/foo/a", `${prefix}/%2e%2e/a`, `${prefix}/foo/a%2Fb`, `${prefix}/foo/a%00b`]) {
    const client = new RoolClient({
      fetch: async () => listing(entry("/foo/a").replace(`${prefix}/foo/a`, href)),
    });
    await assert.rejects(client.machine("machine").files.list(), /invalid|outside/);
  }
});

test("public file and directory watches distinguish a failed feed from missing or unreadable data", { timeout: 2000 }, async t => {
  const interrupted = new TypeError("Load failed");
  const client = new RoolClient({
    fetch: async (input, init) => {
      if (init?.method === "REPORT") throw interrupted;
      return new URL(String(input)).pathname === prefix + home ? listing(entry(home, true)) : new Response(null, { status: 404 });
    },
  });
  const files = client.machine("machine").files;
  const folder = await new Promise<MachineDirectoryView>(resolve => {
    t.after(files.watchDirectory(home, view => { if (!view.loading) resolve(view); }));
  });
  const file = await new Promise<MachineFileView>(resolve => {
    t.after(files.watchFile(cache, view => { if (!view.loading) resolve(view); }));
  });
  assert.equal(folder.directory?.path, home);
  assert.equal(file.entry, null);
  for (const view of [folder, file]) {
    assert.equal(view.error, null);
    assert.equal(view.syncError, interrupted);
  }
});

test("home snapshots and incremental sync preserve the namespace preference and wait", async () => {
  let reports = 0;
  let deliver!: (response: Response) => void;
  const preferences: string[] = [];
  const client = new RoolClient({
    fetch: async (_input, init) => {
      if (init?.method === "PROPFIND") return listing(entry(home, true) + entry(cache));
      assert.equal(init?.method, "REPORT");
      preferences.push(new Headers(init.headers).get("Prefer")!);
      if (++reports === 1) return listing(entry("/", true) + entry("/home", true), "initial");
      return new Promise<Response>((resolve, reject) => {
        deliver = resolve;
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    },
  });
  const files = client.machine("machine").files;
  let stop = () => {};
  let onDeleted = () => {};
  try {
    await new Promise<void>(resolve => {
      stop = files.watchDirectory(home, view => {
        if (view.loading || view.error) return;
        if (view.entries.some(entry => entry.path === cache)) resolve();
        else onDeleted();
      }, { recursive: true });
    });
    assert.equal(preferences[0], "rool-include-home");
    assert.match(preferences[1], /wait=\d+, rool-include-home/);
    const deleted = new Promise<void>(resolve => { onDeleted = resolve; });
    deliver(listing(`<d:response><d:href>${files.href(cache)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`, "next"));
    await deleted;
  } finally {
    stop();
  }
});
