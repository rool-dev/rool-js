/**
 * Local integration test for the SDK machine API.
 */

import assert from "node:assert/strict";
import type {
  MachineSettings,
  MachineSummary,
  RoolProblemDetails,
} from "../../../src/index.js";
import { assertMachineSummary, expectProblem } from "./assertions.js";
import {
  API_URL,
  createHomeMachine,
  createTestClient,
  MachineCleanup,
  runSmokeTest,
} from "./harness.js";

const client = createTestClient();
const machineCleanup = new MachineCleanup(client);

async function main(): Promise<void> {
  console.log(`[test API] ${API_URL}\n`);

  console.log("Creating and listing a machine...");
  const name = `SDK machine routes ${Date.now()}`;
  const created = machineCleanup.track(await createHomeMachine(client, { name }));
  assertMachineSummary(created);
  assert.equal(created.name, name);
  assert.equal(created.role, "editor");
  assert.equal(created.memberCount, 1);

  const machines = await client.listMachines();
  machines.forEach(assertMachineSummary);
  assert(machines.some((machine) => machine.id === created.id));

  console.log("Reading machine identity and replacing settings...");
  const machine = client.machine(created.id);
  assert.equal(machine, client.machine(created.id));
  const details: MachineSummary = await machine.get();
  assertMachineSummary(details);
  assert.equal(details.id, created.id);
  assert.equal(details.webDavUrl, created.webDavUrl);
  assert.equal(details.inboundEmailAddress, created.inboundEmailAddress);
  assert.equal(details.state, "active");

  assert.deepEqual(await machine.settings.get(), { name });
  const renamed: MachineSettings = { name: `${name} renamed` };
  assert.deepEqual(await machine.settings.replace(renamed), renamed);
  assert.deepEqual(await machine.settings.get(), renamed);

  console.log("Changing the size...");
  assert.equal(created.memoryMib, 512);
  const resized = await machine.setMemory(1024);
  assert(resized);
  assert.equal(resized.memoryMib, 1024);
  assert.equal((await machine.get()).memoryMib, 1024);
  await expectProblem(() => machine.setMemory(768), 400, "invalid_machine_memory");
  await machine.setMemory(512);

  console.log("Setting the theme, icon and instructions...");
  const theme = { mode: "dark" };
  const icon = "data:image/png;base64,iVBORw0KGgo=";
  assert.deepEqual(await machine.settings.setTheme(theme), theme);
  assert.equal(await machine.settings.setIcon(icon), icon);
  assert.equal(
    await machine.settings.setInstructions("Be brief."),
    "Be brief.",
  );
  assert.equal(await machine.settings.getInstructions(), "Be brief.");
  const branded = (await client.listMachines()).find(
    (m) => m.id === created.id,
  );
  assert.deepEqual(branded?.theme, theme);
  assert.equal(branded?.icon, icon);
  await expectProblem(
    () => machine.settings.setIcon("https://example.test/icon.png"),
    400,
    "invalid_machine_branding",
  );
  assert.equal(await machine.settings.setTheme(null), null);
  assert.equal(await machine.settings.setIcon(null), null);
  assert.equal(await machine.settings.setInstructions(""), "");

  console.log("Setting the machine hostname...");
  const home = (await client.listAccounts()).find((account) => account.home);
  const plan = (await client.getPricing()).plans.find(
    (plan) => plan.id === home?.plan,
  );
  // An account with no plan has no plan's features.
  const customHostname = plan?.features.customHostname ?? false;
  if (!customHostname) {
    await expectProblem(
      () => machine.setHostname(`sdk-${Date.now()}`),
      403,
      "plan_upgrade_required",
    );
  } else {
    const hostname = `sdk-${Date.now()}`;
    const withHostname = await machine.setHostname(hostname);
    assert(withHostname);
    assertMachineSummary(withHostname);
    assert.equal(withHostname.hostname, hostname);
    assert(withHostname.webDavUrl.startsWith(`https://${hostname}.`));
    assert(withHostname.inboundEmailAddress.startsWith(`${hostname}@`));
    assert.equal((await machine.get()).hostname, hostname);
    await expectProblem(
      () => machine.setHostname("Invalid Hostname"),
      400,
      "hostname_unavailable",
    );
  }

  console.log("Fetching an external URL...");
  const fetched = await machine.fetchUrl("https://example.com/");
  assert.equal(fetched.status, 200);
  assert((await fetched.text()).includes("Example Domain"));

  const blocked = await machine.fetchUrl("http://127.0.0.1:1357/health");
  assert.equal(blocked.status, 403);
  const blockedProblem = (await blocked.json()) as RoolProblemDetails;
  assert.equal(blockedProblem.code, "destination_not_allowed");

  console.log("Duplicating and deleting machines...");
  const duplicate = machineCleanup.track(
    await machine.duplicate({ name: `${name} duplicate` }),
  );
  assertMachineSummary(duplicate);
  assert.notEqual(duplicate.id, created.id);
  assert.equal(duplicate.role, "editor");
  if (customHostname) {
    const taken = (await machine.get()).hostname;
    await expectProblem(
      () => client.machine(duplicate.id).setHostname(taken),
      400,
      "hostname_unavailable",
    );
  }

  await client.machine(duplicate.id).delete();
  machineCleanup.forget(duplicate.id);
  await machine.delete();
  machineCleanup.forget(created.id);
  assert.notEqual(machine, client.machine(created.id));
  await expectProblem(() => machine.get(), 404, "not_found");

  console.log("\n✅ SDK machine route smoke tests passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
