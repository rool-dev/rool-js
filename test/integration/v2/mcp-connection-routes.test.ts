/** Local MCP smoke test. Reads state without starting external OAuth consent. */
import assert from "node:assert/strict";
import { expectProblem } from "./assertions.js";
import { createHomeMachine, createTestClient, MachineCleanup, runSmokeTest } from "./harness.js";

const client = createTestClient();
const unauthenticatedClient = createTestClient(null);
const machineCleanup = new MachineCleanup(client);

async function main(): Promise<void> {
  const owned = machineCleanup.track(
    await createHomeMachine(client, { name: `SDK MCP routes ${Date.now()}` }),
  );
  const machine = client.machine(owned.id);

  console.log("Checking machine MCP provider authentication and catalog...");
  await expectProblem(
    () => unauthenticatedClient.machine(owned.id).mcpProviders.list(),
    401,
    "authentication_required",
  );
  const providers = await machine.mcpProviders.list();
  assert(Array.isArray(providers));
  for (const provider of providers) {
    assert.equal(typeof provider.id, "string");
    assert.equal(typeof provider.name, "string");
    assert.equal(typeof provider.description, "string");
    if (provider.logoUrl !== undefined) {
      assert.equal(new URL(provider.logoUrl).protocol, "https:");
    }
  }

  console.log(
    "Reading connections and checking provider authorization errors...",
  );
  const connections = await machine.mcpConnections.list();
  for (const connection of connections) {
    assert.equal(typeof connection.hostname, "string");
    assert(connection.hostname.length > 0);
    if (connection.description !== undefined) {
      assert.equal(typeof connection.description, "string");
      assert(
        connection.description.length > 0 &&
          connection.description.length <= 160,
      );
    }
    assert.deepEqual(
      await machine.mcpConnections.get(connection.id),
      connection,
    );
  }
  await expectProblem(
    () =>
      unauthenticatedClient
        .machine(owned.id)
        .mcpProviders.startAuthorization("sdk-no-such-provider"),
    401,
    "authentication_required",
  );
  await expectProblem(
    () => machine.mcpProviders.startAuthorization("sdk-no-such-provider"),
    404,
    "mcp_provider_not_found",
  );
  assert.deepEqual(await machine.mcpConnections.list(), connections);
  console.log("MCP provider and connection routes passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
