import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { DeviceLoginError, NodeAuth } from "../src/auth-node.js";

const start = {
  device_code: "private", user_code: "001-002-003", expires_in: 1800, interval: 5,
  verification_uri: "https://example.com/device", verification_uri_complete: "https://example.com/device#001-002-003",
};

test("device login waits, backs off, collects once and refreshes stored credentials", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const dir = await mkdtemp(join(tmpdir(), "rool-device-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const polls: number[] = [];
  const auth = new NodeAuth({
    apiUrl: "https://api.example.com", credentialsPath: join(dir, "auth.json"),
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (url === "https://example.com/auth/device/start") {
        assert.deepEqual(body, { client_label: "Example" });
        return Response.json(start);
      }
      if (url === "https://example.com/auth/refresh") {
        assert.deepEqual(body, { refresh_token: "r", rool_token: "proof" });
        return Response.json({ id_token: "fresh", refresh_token: "r", expires_in: 3600 });
      }
      assert.equal(url, "https://example.com/auth/device/poll");
      assert.deepEqual(body, { device_code: start.device_code });
      polls.push(Date.now());
      const error = ["authorization_pending", "slow_down", "authorization_pending"][polls.length - 1];
      return error ? Response.json({ error }, { status: 400 })
        : Response.json({ id_token: "id", refresh_token: "r", rool_token: "proof", expires_in: 60 });
    },
  });
  const events: boolean[] = [];
  auth.onAuthStateChanged(value => events.push(value));
  const login = await auth.startDeviceLogin({ clientLabel: "Example" });
  assert.equal(login.expiresAt, 1801000);
  assert.equal(login.userCode, start.user_code);
  assert.equal(login.verificationUriComplete, start.verification_uri_complete);
  assert(!JSON.stringify(login).includes(start.device_code));
  const result = login.waitForAuthorization();
  assert.equal(login.waitForAuthorization(), result);
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(5000);
    await setImmediate();
  }
  await result;
  assert.deepEqual(polls, [6000, 11000, 21000, 31000]);
  assert.deepEqual(events, [true]);
  assert.equal(await auth.getAccessToken(), "fresh");
});

for (const code of ["access_denied", "expired_token", "cancel"]) {
  test(`device login stops on ${code} and sends no label by default`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let polls = 0;
    const auth = new NodeAuth({ fetch: async (url, init) => {
      if (String(url).endsWith("/start")) {
        assert.deepEqual(JSON.parse(String(init?.body)), {});
        return Response.json(start);
      }
      polls++;
      return Response.json({ error: code }, { status: 400 });
    } });
    const login = await auth.startDeviceLogin();
    const controller = new AbortController();
    const result = login.waitForAuthorization({ signal: controller.signal });
    if (code === "cancel") controller.abort();
    t.mock.timers.tick(5000);
    await assert.rejects(result, error => code === "cancel" ? error instanceof Error && error.name === "AbortError"
      : error instanceof DeviceLoginError && error.code === code);
    assert.equal(polls, code === "cancel" ? 0 : 1);
  });
}
