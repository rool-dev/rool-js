/**
 * Local integration test for running a program on a machine without a shell.
 */

import assert from "node:assert/strict";
import { createHomeMachine, createTestClient, MachineCleanup, runSmokeTest } from "./harness.js";

const client = createTestClient();
const machineCleanup = new MachineCleanup(client);

async function main(): Promise<void> {
  const created = machineCleanup.track(
    await createHomeMachine(client, { name: `SDK execv routes ${Date.now()}` }),
  );
  const machine = client.machine(created.id);

  console.log("Each argument reaches the program as it was given...");
  // A shell would need these quoted, and would expand $HOME.
  const given = await machine.execv(["/usr/bin/printf", "%s\\n", "café & $HOME", "", "-n"]);
  assert.equal(given.exitCode, 0);
  assert.equal(given.stderr, "");
  assert.equal(given.stdout, "café & $HOME\n\n-n\n");

  console.log("A program starts where a shell command does...");
  const home = (await machine.exec({ command: "pwd" })).stdout.trim();
  assert.equal((await machine.execv(["/bin/pwd"])).stdout.trim(), home);

  console.log("A program reads stdin, writes stderr and keeps its exit code...");
  const sorted = await machine.execv(["/usr/bin/sort", "-u"], { stdin: "Maya\nSam\nMaya\n" });
  assert.equal(sorted.exitCode, 0);
  assert.equal(sorted.stdout, "Maya\nSam\n");
  const failed = await machine.execv(["/bin/sh", "-c", "printf 'stderr test' >&2; exit 7"]);
  assert.equal(failed.exitCode, 7);
  assert.equal(failed.stderr, "stderr test");

  console.log("A program's output streams until its exit...");
  const output = { stdout: "", stderr: "" };
  let exitCode: number | undefined;
  for await (const event of machine.execvStream(["/bin/sh", "-c", "printf out; printf err >&2; exit 4"])) {
    if (event.type === "exit") exitCode = event.exitCode;
    else output[event.type] += new TextDecoder().decode(event.data);
  }
  assert.deepEqual(output, { stdout: "out", stderr: "err" });
  assert.equal(exitCode, 4);

  console.log("A program must be given by its absolute path...");
  await assert.rejects(machine.execv(["printf", "x"]), { status: 400, code: "invalid_exec_request" });

  console.log("\n✅ SDK execv route smoke tests passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
