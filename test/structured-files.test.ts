import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolFileError, type MachineFiles, type MachineFileInfo } from "../src/files.js";
import type { RoolObjectPath } from "../src/structured.js";
import { createMachineStructuredApis } from "../src/structured.js";

const path: RoolObjectPath = "/space/notes/one.json";

test("object listings are fresh server reads, without a watched cache", async () => {
  const requests: unknown[] = [];
  const { objects } = createMachineStructuredApis({
    async list(directory, options) {
      requests.push([directory, options]);
      return [{ path, kind: "file" }, { path: "/space/notes/.schema.json", kind: "file" }] as MachineFileInfo[];
    },
  } as MachineFiles);
  assert.deepEqual(await objects.list(), [path]);
  assert.deepEqual(await objects.list({ collection: "notes" }), [path]);
  assert.deepEqual(requests, [
    ["/space", { recursive: true, signal: undefined }],
    ["/space/notes", { recursive: false, signal: undefined }],
  ]);
});

test("missing collections list as empty, but other listing failures propagate", async () => {
  let status = 404;
  const { objects } = createMachineStructuredApis({
    async list() { throw new RoolFileError(new Response(null, { status }), ""); },
  } as unknown as MachineFiles);
  assert.deepEqual(await objects.list({ collection: "notes" }), []);
  status = 403;
  await assert.rejects(() => objects.list(), { status: 403 });
});

test("body reads batch without metadata lookups and split oversized archives", async () => {
  const batches: number[] = [];
  const { objects } = createMachineStructuredApis({
    async readMultiple(paths) {
      batches.push(paths.length);
      if (paths.length > 64) throw new RoolFileError(new Response(null, { status: 413 }), "");
      return paths.map(path => ({ ok: true, path, etag: "v1", body: new TextEncoder().encode('{"title":"One"}') }));
    },
  } as MachineFiles);
  const paths = Array.from({ length: 130 }, (_, i) => `/space/notes/item${i}.json` as RoolObjectPath);
  const result = await objects.getMultiple(paths);
  assert.equal(result.length, 130);
  assert.deepEqual(result[0]?.body, { title: "One" });
  assert.deepEqual(batches, [128, 64, 64, 2]);
});

test("a broken file reads as missing without failing other reads", async () => {
  const bodies: Record<string, Uint8Array | string> = {
    "/space/notes/one.json": '{"title":"One"}',
    "/space/notes/cut.json": '{"title":',
    "/space/notes/list.json": "[1,2]",
    "/space/notes/null.json": "null",
    "/space/notes/text.json": '"x"',
    "/space/notes/empty.json": "",
    "/space/notes/latin1.json": new Uint8Array([0x7b, 0x22, 0xe9, 0x22, 0x3a, 0x31, 0x7d]),
    "/space/notes/.schema.json": '{"fields":[{"name":"title","type":{"kind":"string"}}]}',
    "/space/cut/.schema.json": "{",
    "/space/nofields/.schema.json": '{"display":{}}',
    "/space/badfields/.schema.json": '{"fields":[null]}',
    "/space/untyped/.schema.json": '{"fields":[{"name":"title"}]}',
  };
  const bytes = (path: string) => {
    const body = bodies[path];
    return typeof body === "string" ? new TextEncoder().encode(body) : body;
  };
  const calls: string[] = [];
  const { objects, collections } = createMachineStructuredApis({
    async list() {
      return Object.keys(bodies).map((path) => ({ path, kind: "file" })) as MachineFileInfo[];
    },
    async readMultiple(paths: readonly string[]) {
      return paths.map((path) => ({ ok: true, path, etag: "v1", body: bytes(path) }));
    },
    async read(path: string) {
      return new Response(bytes(path) as BodyInit, { headers: { ETag: "v1" } });
    },
    async stat() {
      return { etag: "v1" };
    },
    async write(path: string, body: string) {
      calls.push(`write ${path}`);
      bodies[path] = body;
    },
    async move(source: string) {
      calls.push(`move ${source}`);
    },
  } as unknown as MachineFiles);

  const broken = ["cut", "list", "null", "text", "empty", "latin1"].map((name) => `/space/notes/${name}.json` as RoolObjectPath);
  assert.deepEqual(await objects.getMultiple([broken[0], path, ...broken.slice(1)]), [
    undefined,
    { path, body: { title: "One" } },
    ...broken.slice(1).map(() => undefined),
  ]);
  for (const one of broken) assert.equal(await objects.get(one), undefined);
  assert.deepEqual((await collections.list()).map((collection) => collection.name), ["notes"]);
  for (const name of ["cut", "nofields", "badfields", "untyped"]) assert.equal(await collections.get(name), undefined);

  // An operation that needs the object says what is wrong, before it changes anything.
  await assert.rejects(() => objects.patch(broken[0], { title: "x" }), /cut\.json does not hold a JSON object/);
  await assert.rejects(() => objects.move(broken[0], "/space/notes/moved.json"), /cut\.json does not hold a JSON object/);
  // A definition that is not one is turned down before anything is written.
  for (const definition of [{}, { fields: "title" }, { fields: [{ name: "title" }] }]) {
    await assert.rejects(() => collections.create("made", definition as never), /Collection made needs a fields list/);
    await assert.rejects(() => collections.replace("cut", definition as never), /Collection cut needs a fields list/);
  }
  assert.deepEqual(calls, []);
  // Replacing it is the repair: that does not read what is there.
  assert.deepEqual(await objects.replace(broken[0], { title: "Mended" }), { path: broken[0], body: { title: "Mended" } });
  const fields = [{ name: "title", type: { kind: "string" as const } }];
  assert.deepEqual((await collections.replace("cut", { fields })).definition, { fields });
  assert.deepEqual(calls, [`write ${broken[0]}`, "write /space/cut/.schema.json"]);
});
