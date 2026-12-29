/**
 * Local integration test for SDK whole-machine live storage reporting.
 */

import assert from "node:assert/strict";
import type { MachineFilePath, MachineStorage } from "../../../src/index.js";
import { createHomeMachine, createTestClient, MachineCleanup, runSmokeTest } from "./harness.js";

const client = createTestClient();
const machineCleanup = new MachineCleanup(client);

function assertConsistent(storage: MachineStorage): void {
  const { files, conversations, objects, home, other } = storage.areas;
  assert.equal(
    files + conversations + objects + home + other,
    storage.usedBytes,
  );
  assert.equal(
    storage.availableBytes,
    Math.max(storage.limitBytes - storage.usedBytes, 0),
  );
  assert(storage.limitBytes <= storage.quotaBytes);
  assert.equal(storage.planBytes, storage.limitBytes);
}

async function main(): Promise<void> {
  const created = machineCleanup.track(
    await createHomeMachine(client, {
      name: `SDK machine storage ${Date.now()}`,
    }),
  );
  const machine = client.machine(created.id);

  console.log("Reading machine storage...");
  const before = await machine.getStorage();
  assertConsistent(before);
  assert(before.usedBytes > 0);
  assert(before.availableBytes > 0);
  assert.equal(before.graceEndsAt, null);

  console.log("Charging an upload to the machine...");
  const path: MachineFilePath = `/rool-drive/storage-${Date.now()}.bin`;
  const body = new Uint8Array(2 * 1024 * 1024).fill(0x5a);
  await machine.files.write(path, body, {
    contentType: "application/octet-stream",
  });

  const after = await machine.getStorage();
  assertConsistent(after);
  assert(
    after.usedBytes >= before.usedBytes + body.byteLength,
    `machine usage grew by only ${after.usedBytes - before.usedBytes} bytes`,
  );
  assert(
    after.availableBytes <= before.availableBytes - body.byteLength,
    `machine availability fell by only ${before.availableBytes - after.availableBytes} bytes`,
  );

  console.log("Setting the machine's quota...");
  const quota = 300 * 1024 * 1024;
  const summary = await machine.setQuota(quota);
  assert.equal(summary?.storageQuotaBytes, quota);
  // The machine was stopped to take the quota; reading starts it again.
  assert.equal((await machine.getStorage()).quotaBytes, quota);
  await assert.rejects(machine.setQuota(1), { status: 400, code: "invalid_quota" });
  assert.equal((await machine.setQuota(null))?.storageQuotaBytes, null);

  console.log("\n✅ SDK whole-machine storage smoke tests passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
