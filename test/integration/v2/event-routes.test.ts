/**
 * Local integration test for SDK account event long polling.
 */

import assert from "node:assert/strict";
import type {
  RoolClientEvent,
  UserAppData,
  UserProfile,
} from "../../../src/index.js";
import { createTestClient, MachineCleanup, runSmokeTest } from "./harness.js";

const USER_APP_DATA_KEY = "__sdk_event_smoke__";
const primaryClient = createTestClient("primary");
const memberClient = createTestClient("member");
const machineCleanup = new MachineCleanup(primaryClient);
let originalUserAppData: UserAppData | null = null;
let originalProfile: UserProfile | null = null;
let unsubscribePrimary = () => {};
let unsubscribeMember = () => {};

function eventQueue(
  subscribe: (listener: (event: RoolClientEvent) => void) => () => void,
): {
  next(): Promise<RoolClientEvent>;
  unsubscribe(): void;
} {
  const events: RoolClientEvent[] = [];
  const waiters: Array<{
    resolve(event: RoolClientEvent): void;
    timeout: ReturnType<typeof setTimeout>;
  }> = [];
  const unsubscribe = subscribe((event) => {
    const waiter = waiters.shift();
    if (!waiter) {
      events.push(event);
      return;
    }
    clearTimeout(waiter.timeout);
    waiter.resolve(event);
  });

  return {
    next: () => {
      const event = events.shift();
      if (event) return Promise.resolve(event);

      return new Promise<RoolClientEvent>((resolve, reject) => {
        const waiter = {
          resolve,
          timeout: setTimeout(() => {
            const index = waiters.indexOf(waiter);
            if (index !== -1) waiters.splice(index, 1);
            reject(new Error("Timed out waiting for an SDK event"));
          }, 10_000),
        };
        waiters.push(waiter);
      });
    },
    unsubscribe,
  };
}

async function nextNonAccountEvent(
  events: ReturnType<typeof eventQueue>,
): Promise<RoolClientEvent> {
  for (;;) {
    const event = await events.next();
    if (event.type !== "account_changed" && event.type !== "acl_changed")
      return event;
  }
}

function assertMachineEvent(
  event: RoolClientEvent,
  type: "machines_changed" | "machine_members_changed",
  machineId: string,
): void {
  assert.equal(event.type, type);
  if (
    event.type === "machines_changed" ||
    event.type === "machine_members_changed"
  ) {
    assert.equal(event.machineId, machineId);
    assert.equal(typeof event.timestamp, "number");
  }
}

async function main(): Promise<void> {
  const primaryEvents = eventQueue((listener) =>
    primaryClient.events.subscribe(listener),
  );
  unsubscribePrimary = primaryEvents.unsubscribe;

  const initial = await primaryEvents.next();
  assert.equal(initial.type, "session");
  if (initial.type !== "session") throw new Error("unreachable");
  assert.equal(initial.session.user.id, (await primaryClient.getUser()).id);

  originalUserAppData = await primaryClient.getUserAppData();
  await primaryClient.setUserAppData(USER_APP_DATA_KEY, Date.now());
  const appDataEvent = await nextNonAccountEvent(primaryEvents);
  assert.equal(appDataEvent.type, "user_app_data_changed");

  originalProfile = await primaryClient.getProfile();
  await primaryClient.replaceProfile({
    ...originalProfile,
    name: `SDK event smoke ${Date.now()}`,
  });
  const profileEvent = await nextNonAccountEvent(primaryEvents);
  assert.equal(profileEvent.type, "profile_changed");

  const machine = machineCleanup.track(
    await primaryClient.createMachine({ name: `SDK events ${Date.now()}` }),
  );
  assertMachineEvent(
    await nextNonAccountEvent(primaryEvents),
    "machines_changed",
    machine.id,
  );

  const memberEvents = eventQueue((listener) =>
    memberClient.events.subscribe(listener),
  );
  unsubscribeMember = memberEvents.unsubscribe;
  assert.equal((await memberEvents.next()).type, "session");

  const primaryMachine = primaryClient.machine(machine.id);
  const memberMachine = memberClient.machine(machine.id);
  const invite = await primaryMachine.invites.create({
    role: "editor",
    maxUses: 1,
  });
  const token = new URL(invite.url).pathname.split("/").at(-1);
  assert(token);
  await memberClient.redeemInvite(token);

  for (const events of [primaryEvents, memberEvents]) {
    const membershipEvents = [
      await nextNonAccountEvent(events),
      await nextNonAccountEvent(events),
    ].sort((left, right) => left.type.localeCompare(right.type));
    assertMachineEvent(
      membershipEvents[0],
      "machine_members_changed",
      machine.id,
    );
    assertMachineEvent(membershipEvents[1], "machines_changed", machine.id);
  }

  const member = await memberClient.getUser();
  await memberMachine.members.remove(member.id);
  const primaryMembershipEvents = [
    await nextNonAccountEvent(primaryEvents),
    await nextNonAccountEvent(primaryEvents),
  ].sort((left, right) => left.type.localeCompare(right.type));
  assertMachineEvent(
    primaryMembershipEvents[0],
    "machine_members_changed",
    machine.id,
  );
  assertMachineEvent(primaryMembershipEvents[1], "machines_changed", machine.id);
  assertMachineEvent(
    await nextNonAccountEvent(memberEvents),
    "machines_changed",
    machine.id,
  );

  await primaryMachine.delete();
  machineCleanup.forget(machine.id);
  assertMachineEvent(
    await nextNonAccountEvent(primaryEvents),
    "machines_changed",
    machine.id,
  );

  unsubscribePrimary();
  unsubscribePrimary = () => {};
  unsubscribeMember();
  unsubscribeMember = () => {};
  console.log("\n✅ SDK account event smoke tests passed.");
}

async function cleanup(): Promise<void> {
  unsubscribePrimary();
  unsubscribeMember();
  await machineCleanup.cleanup();
  if (originalUserAppData) {
    if (Object.hasOwn(originalUserAppData, USER_APP_DATA_KEY)) {
      await primaryClient.setUserAppData(
        USER_APP_DATA_KEY,
        originalUserAppData[USER_APP_DATA_KEY],
      );
    } else {
      await primaryClient.deleteUserAppData(USER_APP_DATA_KEY);
    }
  }
  if (originalProfile) await primaryClient.replaceProfile(originalProfile);
}

runSmokeTest(main, cleanup);
