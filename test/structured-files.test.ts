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
