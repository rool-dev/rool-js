/**
 * Local integration test for the SDK-owned file tree and reactive sync loop.
 */

import assert from "node:assert/strict";
import type {
  MachineFilePath,
} from "../../../src/index.js";
import {
  createCheckedFetch,
  createHomeMachine,
  createTestClient,
  MachineCleanup,
  runSmokeTest,
  waitForFileTree,
  observeDirectory,
} from "./harness.js";

const checkedFetch = createCheckedFetch();
let beforeInvalidIncrementalSync: (() => Promise<void>) | null = null;
let initialSyncRequests = 0;

const syncFetch: typeof fetch = async (input, init) => {
  let body = init?.body;
  const isSyncReport = init?.method === "REPORT" && typeof body === "string";
  const isIncremental =
    isSyncReport && /<(?:\w+:)?sync-token\b/i.test(body as string);
  if (isSyncReport && !isIncremental) initialSyncRequests += 1;
  if (isIncremental && beforeInvalidIncrementalSync) {
    const prepareFilesystem = beforeInvalidIncrementalSync;
    beforeInvalidIncrementalSync = null;
    await prepareFilesystem();
    body = (body as string).replace(
      /(<(?:\w+:)?sync-token\b[^>]*>)([^<]+)(<\/(?:\w+:)?sync-token>)/i,
      (_element, open: string, token: string, close: string) => {
        const parts = token.split(":");
        assert.equal(parts.length, 4, `unexpected sync token: ${token}`);
        parts[2] = (BigInt(parts[2]) + 1n).toString();
        return `${open}${parts.join(":")}${close}`;
      },
    );
  }

  return checkedFetch(input, { ...init, body });
};

const client = createTestClient("primary", syncFetch);
const machineCleanup = new MachineCleanup(client);

async function runGuest(machineId: string, command: string): Promise<void> {
  const result = await client.machine(machineId).exec({ command });
  assert.equal(result.exitCode, 0, result.stderr || result.stdout);
}

async function main(): Promise<void> {
  const created = machineCleanup.track(
    await createHomeMachine(client, {
      name: `SDK reactive synchronization ${Date.now()}`,
    }),
  );
  const machine = client.machine(created.id);
  const files = machine.files;
  assert.equal(machine, client.machine(created.id));

  const namespace = `sdk-sync-${Date.now()}`;
  const reconciledPath: MachineFilePath = `/rool-drive/${namespace}/reconciled.txt`;
  const davPath: MachineFilePath = `/rool-drive/${namespace}/dav.txt`;
  const guestPath: MachineFilePath = `/rool-drive/${namespace}/guest.txt`;

  await files.createDirectory(`/rool-drive/${namespace}`);
  console.log("Watching one SDK-owned file tree and ETag cache...");
  beforeInvalidIncrementalSync = async () => {
    await files.write(reconciledPath, "created before token invalidation", {
      createParents: true,
      contentType: "text/plain",
    });
  };
  const view = observeDirectory(files, `/rool-drive/${namespace}`);
  console.log("Reconciling the loaded directory after token invalidation...");
  await waitForFileTree(
    files,
    () => view.get(reconciledPath) !== undefined,
  );
  assert(
    initialSyncRequests >= 2,
    "invalid token did not trigger initial sync",
  );

  console.log("Applying DAV changes through the long-poll sync loop...");
  const written = await files.write(davPath, "written through DAV", {
    contentType: "text/plain",
  });
  await waitForFileTree(files, () => view.etag(davPath) === written.etag);
  assert.equal(view.get(davPath)?.etag, written.etag);

  console.log(
    "Applying guest-created and guest-deleted files to the same tree...",
  );
  await runGuest(
    machine.id,
    `set -euo pipefail; printf 'written by guest' > '/rool-drive/${namespace}/guest.txt'; rm '/rool-drive/${namespace}/dav.txt'`,
  );
  await waitForFileTree(
    files,
    () =>
      view.get(guestPath) !== undefined &&
      view.get(davPath) === undefined,
  );
  assert.equal(view.get(guestPath)?.kind, "file");
  assert.deepEqual(
    view.current.entries
      .map((entry) => entry.path)
      .sort(),
    [guestPath, reconciledPath].sort(),
  );
  assert.equal(view.current.error, null);

  view.stop();
  console.log("\n✅ SDK reactive synchronization smoke tests passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
