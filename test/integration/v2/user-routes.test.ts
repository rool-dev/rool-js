/**
 * Local integration test for the SDK session and user API.
 */

import assert from "node:assert/strict";
import type {
  RoolSession,
  RoolAccount,
  RoolUser,
  UserAppData,
  UserProfile,
} from "../../../src/index.js";
import {
  assertIsoDate,
  assertMachineSummary,
  expectProblem,
} from "./assertions.js";
import { API_URL, createTestClient, runSmokeTest } from "./harness.js";

function validateTestApiUrl(): void {
  const url = new URL(API_URL);
  const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const isSecure = url.protocol === "https:";
  const isLoopbackHttp =
    url.protocol === "http:" && loopbackHosts.has(url.hostname);

  if (!isSecure && !isLoopbackHttp) {
    throw new Error(
      "ROOL_TEST_API_URL must use HTTPS unless it targets loopback",
    );
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(
      "ROOL_TEST_API_URL must not contain credentials, a query, or a fragment",
    );
  }
}

validateTestApiUrl();
const USER_APP_DATA_KEYS = [
  "__sdk_user_app_data_smoke_a__",
  "__sdk_user_app_data_smoke_b__",
] as const;
const client = createTestClient();
const unauthenticatedClient = createTestClient(null);

let originalProfile: UserProfile | null = null;
let originalUserAppData: UserAppData | null = null;
let deletionRequested = false;

function assertUser(user: RoolUser): void {
  assert.equal(typeof user.id, "string");
  assert.equal(typeof user.email, "string");
  assert(user.photoUrl === null || typeof user.photoUrl === "string");
  assert.equal(typeof user.totalCreditsUsed, "number");
  assertIsoDate(user.createdAt, "user.createdAt");
  if (user.lastActivity !== null) {
    assertIsoDate(user.lastActivity, "user.lastActivity");
  }
}

function assertAccount(account: RoolAccount): void {
  assert.equal(typeof account.id, "string");
  assert.equal(typeof account.home, "boolean");
  assert(account.role === "admin" || account.role === "member");
  assert(["standard", "plus", "pro", "essential", "scale", "none"].includes(account.plan));
  assert.equal(typeof account.balanceUsd, "number");
  assert.equal(typeof account.balanceCredits, "number");
  if (account.compedUntil !== null)
    assertIsoDate(account.compedUntil, "account.compedUntil");
  assertIsoDate(account.refilledAt, "account.refilledAt");
  if (account.subscription !== null) {
    assert(["stripe", "apple"].includes(account.subscription.provider));
    assert(
      ["active", "cancelling", "past_due", "ended", "unknown"].includes(
        account.subscription.status,
      ),
    );
  }
}

async function main(): Promise<void> {
  console.log(`[test API] ${API_URL}\n`);

  console.log("Checking authentication...");
  await expectProblem(
    () => unauthenticatedClient.user.get(),
    401,
    "authentication_required",
  );

  console.log(
    "Reading the user, accounts, profile, user app data, and session...",
  );
  const user = await client.user.get();
  assertUser(user);
  const accounts = await client.listAccounts();
  accounts.forEach(assertAccount);
  const home = accounts.find((account) => account.home);
  assert(home, "The user has a home account");
  assert.deepEqual(await client.account(home.id).get(), home);
  await expectProblem(
    () => client.account("no-such-account").get(),
    404,
    "account_not_found",
  );

  console.log("Reading email access and checking validation...");
  await expectProblem(
    () => unauthenticatedClient.user.emailAccess.list(),
    401,
    "authentication_required",
  );
  assert(Array.isArray(await client.user.emailAccess.list()));
  await expectProblem(
    () => client.user.emailAccess.requestConfirmation("not-an-email"),
    400,
    "invalid_email_access_address",
  );

  const profile = await client.user.profile.get();
  assert.deepEqual(Object.keys(profile).sort(), ["marketingOptIn", "name"]);
  originalProfile = profile;

  const userAppData = await client.user.appData.get();
  assert(
    userAppData !== null &&
      typeof userAppData === "object" &&
      !Array.isArray(userAppData),
  );
  originalUserAppData = userAppData;

  const session: RoolSession = await client.getSession();
  assert.deepEqual(session.user, user);
  assert.deepEqual(session.accounts, accounts);
  assert.deepEqual(session.profile, profile);
  assert.deepEqual(session.userAppData, userAppData);
  assert(Array.isArray(session.machines));
  session.machines.forEach(assertMachineSummary);
  assert(session.syncToken);
  assert(session.server.version);
  assert(session.server.minimumSdkVersion);
  assert.equal(session.server.compatibility, "ok");

  console.log("Replacing and validating the profile...");
  const replacementProfile: UserProfile = {
    ...profile,
    name: `SDK user routes smoke ${Date.now()}`,
  };
  assert.deepEqual(
    await client.user.profile.replace(replacementProfile),
    replacementProfile,
  );
  assert.deepEqual(await client.user.profile.get(), replacementProfile);

  await expectProblem(
    () =>
      client.user.profile.replace({
        name: replacementProfile.name,
      } as UserProfile),
    400,
    "invalid_profile",
  );

  console.log("Setting and validating user app data keys...");
  const values = [
    { ranAt: new Date().toISOString() },
    `concurrent-${Date.now()}`,
  ];
  await Promise.all(
    USER_APP_DATA_KEYS.map((key, index) =>
      client.user.appData.set(key, values[index]),
    ),
  );
  const updatedUserAppData = await client.user.appData.get();
  USER_APP_DATA_KEYS.forEach((key, index) => {
    assert.deepEqual(updatedUserAppData[key], values[index]);
  });

  await expectProblem(
    () =>
      client.user.appData.set(
        USER_APP_DATA_KEYS[0],
        "x".repeat(10 * 1024 * 1024),
      ),
    413,
    "user_app_data_too_large",
  );

  console.log("Reading the localized greeting...");
  const greeting = await client.getGreeting("en");
  assert(greeting.title);
  assert(greeting.text.startsWith("## "));

  console.log("Reading the pricing, signed in and not...");
  const pricing = await client.getPricing();
  assert(["stripe", "apple"].includes(pricing.market.kind));
  for (const plan of pricing.plans) {
    assert(plan.credits.start <= plan.credits.cap);
    assert(pricing.memory.sizesMib.includes(plan.machineMemoryMib));
    for (const upgrade of plan.upgrades)
      assert(pricing.plans.some((p) => p.id === upgrade));
  }
  assert(pricing.memory.usdPerUnitHour > 0);
  assert(pricing.memory.sizesMib.includes(pricing.memory.unitMib));
  assert(pricing.dollars.topUp.minUsd < pricing.dollars.topUp.maxUsd);
  assert(pricing.usage.some((price) => price.kind === "tokens"));
  assert.deepEqual(
    (await unauthenticatedClient.getPricing()).usage,
    pricing.usage,
  );

  console.log("Scheduling and cancelling user deletion...");
  await client.user.delete();
  deletionRequested = true;
  const restoredUser = await client.user.get();
  deletionRequested = false;
  assertUser(restoredUser);
  assert.equal(restoredUser.id, user.id);

  console.log("\n✅ SDK user route smoke tests passed.");
}

async function cleanup(): Promise<void> {
  if (!originalProfile && !originalUserAppData && !deletionRequested) return;
  console.log("\nRestoring the local test user...");

  if (deletionRequested) {
    await client.user.get();
    deletionRequested = false;
  }
  if (originalProfile) await client.user.profile.replace(originalProfile);
  if (originalUserAppData) {
    for (const key of USER_APP_DATA_KEYS) {
      if (Object.hasOwn(originalUserAppData, key)) {
        await client.user.appData.set(key, originalUserAppData[key]);
      } else {
        await client.user.appData.delete(key);
      }
    }
  }
}

runSmokeTest(main, cleanup);
