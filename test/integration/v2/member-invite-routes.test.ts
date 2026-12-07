/**
 * Local integration test for the SDK member and invite API.
 */

import assert from "node:assert/strict";
import type { MachineInvite, MachineMember } from "../../../src/index.js";
import { assertIsoDate, expectProblem } from "./assertions.js";
import { createHomeMachine, createTestClient, MachineCleanup, runSmokeTest } from "./harness.js";

const primaryClient = createTestClient("primary");
const memberClient = createTestClient("member");
const publicClient = createTestClient(null);
const machineCleanup = new MachineCleanup(primaryClient);

function assertMember(member: MachineMember): void {
  assert.equal(typeof member.userId, "string");
  assert.equal(typeof member.email, "string");
  assert(member.name === null || typeof member.name === "string");
  assert(["editor", "viewer"].includes(member.role));
  assert(member.photoUrl === null || typeof member.photoUrl === "string");
}

function assertInvite(invite: MachineInvite): void {
  assert.equal(typeof invite.id, "string");
  assert(["editor", "viewer"].includes(invite.role));
  assert(invite.email === null || typeof invite.email === "string");
  assert.equal(typeof invite.createdById, "string");
  assertIsoDate(invite.createdAt);
  assertIsoDate(invite.expiresAt);
  assert(invite.maxUses === null || Number.isInteger(invite.maxUses));
  assert(Number.isInteger(invite.useCount));
}

function assertListedInvite(invite: MachineInvite): void {
  assertInvite(invite);
  assert.deepEqual(Object.keys(invite).sort(), [
    "createdAt",
    "createdById",
    "email",
    "expiresAt",
    "id",
    "maxUses",
    "role",
    "useCount",
  ]);
}

async function main(): Promise<void> {
  const primary = await primaryClient.user.get();
  const member = await memberClient.user.get();
  const primaryProfile = await primaryClient.user.profile.get();
  const memberProfile = await memberClient.user.profile.get();
  assert.notEqual(
    primary.id,
    member.id,
    "member token must belong to another user",
  );
  const machine = machineCleanup.track(
    await createHomeMachine(primaryClient, {
      name: `SDK member routes ${Date.now()}`,
    }),
  );
  const primaryMachine = primaryClient.machine(machine.id);
  const memberMachine = memberClient.machine(machine.id);

  console.log("Creating and listing a machine invite...");
  const invite = await primaryMachine.invites.create({
    role: "editor",
    expiresInDays: 1,
    maxUses: 2,
  });
  assertInvite(invite);
  assert.equal(invite.createdById, primary.id);
  assert.equal(invite.role, "editor");
  assert.equal(invite.maxUses, 2);
  assert.equal(invite.emailStatus, null);

  const emailInvite = await primaryMachine.invites.create({
    role: "viewer",
    email: member.email,
    expiresInDays: 1,
  });
  assertInvite(emailInvite);
  assert.equal(emailInvite.email, member.email);
  assert.equal(emailInvite.maxUses, 1);
  assert.notEqual(emailInvite.emailStatus, null);

  const listedInvites = await primaryMachine.invites.list();
  assert.equal(listedInvites.length, 2);
  listedInvites.forEach(assertListedInvite);
  assert(listedInvites.some((item) => item.id === invite.id));
  assert(listedInvites.some((item) => item.id === emailInvite.id));

  const token = new URL(invite.url).pathname.split("/").at(-1);
  const emailToken = new URL(emailInvite.url).pathname.split("/").at(-1);
  assert(token, "created invite URL should contain its token");
  assert(emailToken, "email invite URL should contain its token");
  const preview = await publicClient.invites.machine.preview(token);
  assert.equal(preview.machineId, machine.id);
  assert.equal(preview.machineName, machine.name);
  assert.equal(preview.role, "editor");
  assert.equal(preview.email, null);
  const emailPreview = await publicClient.invites.machine.preview(emailToken);
  assert.equal(emailPreview.machineId, machine.id);
  assert.equal(emailPreview.email, member.email);
  await primaryMachine.invites.revoke(emailInvite.id);

  console.log("Redeeming the invite and replacing the member role...");
  assert.deepEqual(await memberClient.invites.machine.redeem(token), {
    machineId: machine.id,
    role: "editor",
    status: "joined",
  });

  const members = await primaryMachine.members.list();
  members.forEach(assertMember);
  assert.equal(members.length, 2);
  const listedPrimary = members.find((item) => item.userId === primary.id);
  const listedMember = members.find((item) => item.userId === member.id);
  assert.equal(listedPrimary?.name, primaryProfile.name);
  assert.equal(listedPrimary?.role, "editor");
  assert.equal(listedMember?.name, memberProfile.name);
  assert.equal(listedMember?.role, "editor");
  assert.deepEqual(await primaryMachine.members.getRole(member.id), {
    role: "editor",
  });
  for (const operation of [
    () => memberMachine.invites.create({ role: "viewer" }),
    () => memberMachine.members.replaceRole(primary.id, { role: "viewer" }),
    () => memberMachine.members.remove(primary.id),
    () => memberMachine.delete(),
  ]) {
    await expectProblem(operation, 403, "forbidden");
  }
  assert.deepEqual(
    await primaryMachine.members.replaceRole(member.id, { role: "viewer" }),
    { role: "viewer" },
  );
  assert.deepEqual(await memberMachine.members.getRole(member.id), {
    role: "viewer",
  });
  await expectProblem(
    () => primaryMachine.members.replaceRole("missing-user", { role: "editor" }),
    409,
    "invite_required",
  );

  console.log("Managing the machine without content access...");
  assert.deepEqual(
    await primaryMachine.members.replaceRole(primary.id, { role: "viewer" }),
    { role: "viewer" },
  );
  await primaryMachine.members.remove(primary.id);
  await expectProblem(() => primaryMachine.get(), 403, "forbidden");
  assert.deepEqual(
    (await primaryMachine.members.list()).map((item) => item.userId),
    [member.id],
  );
  assert.equal((await primaryMachine.invites.list()).length, 1);
  const accountMachine = (await primaryClient.account(machine.accountId).machines.list())
    .find((item) => item.id === machine.id);
  assert.equal(accountMachine?.role, null);
  assert.deepEqual(
    await primaryMachine.members.replaceRole(primary.id, { role: "editor" }),
    { role: "editor" },
  );
  assert.equal((await primaryMachine.get()).role, "editor");

  console.log("Leaving the machine and revoking the invite...");
  await memberMachine.members.remove(member.id);
  assert.deepEqual(
    (await primaryMachine.members.list()).map((item) => item.userId),
    [primary.id],
  );

  await primaryMachine.invites.revoke(invite.id);
  assert.deepEqual(await primaryMachine.invites.list(), []);
  await expectProblem(
    () => publicClient.invites.machine.preview(token),
    410,
    "invite_revoked",
  );

  await primaryMachine.delete();
  machineCleanup.forget(machine.id);
  console.log("\n✅ SDK member and invite route smoke tests passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
