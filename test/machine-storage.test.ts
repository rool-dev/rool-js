import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, type MachineStorage } from "../src/index.js";

test("getStorage reads machine storage details and forwards cancellation", async () => {
  const controller = new AbortController();
  const storage: MachineStorage = {
    usedBytes: 120,
    planBytes: 100,
    availableBytes: 0,
    graceEndsAt: "2026-09-02T13:32:44.165Z",
    areas: { files: 50, conversations: 30, objects: 20, home: 15, other: 5 },
  };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/machines/machine%2Fid/storage");
      assert.equal(init?.method ?? "GET", "GET");
      assert.equal(init?.signal, controller.signal);
      return Response.json(storage);
    },
  });
  assert.deepEqual(await client.machine("machine/id").getStorage({ signal: controller.signal }), storage);
});

test("getStorage rejects an aborted request without fetching", async () => {
  const controller = new AbortController();
  controller.abort();
  const client = new RoolClient({
    fetch: async () => {
      assert.fail("An aborted request must not fetch");
    },
  });
  await assert.rejects(client.machine("m1").getStorage({ signal: controller.signal }), { name: "AbortError" });
});
