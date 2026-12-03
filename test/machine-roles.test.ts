import assert from "node:assert/strict";
import test from "node:test";
import { RoolClient, type AccountInviteMachine, type AccountMachine, type MachineInviteRole, type MachineMemberRoleConfiguration, type MachineRole } from "../src/index.js";

// Exhaustive at compile time, including the roles granted by account invites.
const roles: Record<MachineRole | MachineInviteRole | MachineMemberRoleConfiguration["role"] | AccountInviteMachine["role"] | NonNullable<AccountMachine["role"]>, true> = {
  editor: true,
  viewer: true,
};

for (const role of Object.keys(roles) as MachineRole[]) {
  test(`machine membership and invitations send the ${role} role unchanged`, async () => {
    const requests: { path: string; method: string | undefined; body: unknown }[] = [];
    const client = new RoolClient({
      apiUrl: "https://api.example.test",
      fetch: async (input, init) => {
        const body = JSON.parse(init?.body as string);
        requests.push({ path: new URL(String(input)).pathname, method: init?.method, body });
        return Response.json(body);
      },
    });
    const machine = client.machine("m1");
    assert.deepEqual(await machine.members.replaceRole("u1", { role }), { role });
    assert.deepEqual(await machine.invites.create({ role }), { role });
    assert.deepEqual(requests, [
      { path: "/v2/machines/m1/members/u1/role", method: "PUT", body: { role } },
      { path: "/v2/machines/m1/invites", method: "POST", body: { role } },
    ]);
  });
}
