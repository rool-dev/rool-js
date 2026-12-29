import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, type MachineStorage } from "../src/index.js";
import { execBody, execReply } from "./helpers/exec.js";

test("getStorage reads machine storage details and forwards cancellation", async () => {
  const controller = new AbortController();
  const storage: MachineStorage = {
    usedBytes: 120,
    quotaBytes: 500,
    limitBytes: 100,
    planBytes: 100,
    availableBytes: 0,
    graceEndsAt: "2026-09-02T13:32:44.000Z",
    areas: { files: 50, conversations: 30, objects: 20, home: 15, other: 5 },
  };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      assert.equal(new URL(String(input)).pathname, "/v2/machines/machine%2Fid/execv");
      assert.equal(init?.method, "POST");
      assert.equal(init?.signal, controller.signal);
      assert.deepEqual(execBody(init), { argv: ["/usr/lib/rool/rool-tool", "disk-usage"], timeoutMs: 70_000 });
      return execReply(JSON.stringify({ used_bytes: 120, quota_bytes: 500, limit_bytes: 100, grace_ends_at: Date.parse(storage.graceEndsAt!) / 1000, areas: storage.areas }));
    },
  });
  assert.deepEqual(await client.machine("machine/id").getStorage({ signal: controller.signal }), storage);
});

test("getStorage validates fields and converts unused capacity and absent grace", async () => {
  const valid = { used_bytes: 20, quota_bytes: 100, limit_bytes: 100, areas: { files: 5, conversations: 5, objects: 5, home: 3, other: 2 } };
  for (const grace of [undefined, 0]) {
    const client = new RoolClient({ fetch: async () => execReply(JSON.stringify({ ...valid, grace_ends_at: grace })) });
    const storage = await client.machine("m1").getStorage();
    assert.equal(storage.availableBytes, 80);
    assert.equal(storage.graceEndsAt, null);
  }
  for (const status of [null, {}, { ...valid, used_bytes: 1.5 }, { ...valid, quota_bytes: "100" }, { ...valid, limit_bytes: undefined }, { ...valid, grace_ends_at: null }, { ...valid, areas: {} }, { ...valid, areas: { ...valid.areas, files: "5" } }]) {
    const client = new RoolClient({ fetch: async () => execReply(JSON.stringify(status)) });
    await assert.rejects(client.machine("m1").getStorage(), /invalid JSON/);
  }
  const failed = new RoolClient({ fetch: async () => execReply("", "quota unavailable", 1) });
  await assert.rejects(failed.machine("m1").getStorage(), /quota unavailable/);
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
