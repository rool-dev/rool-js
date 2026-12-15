/**
 * Local integration test for the SDK voucher API.
 *
 * Issuing a voucher takes a superadmin, so this covers the routes a signed-in
 * user reaches without one: the list, and how unknown codes and ids fail.
 */

import assert from "node:assert/strict";
import type { Voucher } from "../../../src/index.js";
import { assertIsoDate, expectProblem } from "./assertions.js";
import { API_URL, createTestClient, runSmokeTest } from "./harness.js";

const client = createTestClient();
const publicClient = createTestClient(null);

const UNKNOWN_CODE = "0000-0000";
const UNKNOWN_VOUCHER_ID = "no-such-voucher";

function assertVoucher(voucher: Voucher): void {
  assert.deepEqual(Object.keys(voucher).sort(), [
    "archivedAt",
    "claimedAt",
    "claimedByName",
    "code",
    "createdAt",
    "description",
    "expiresAt",
    "id",
    "note",
    "url",
    "voucher",
  ]);
  assert.match(voucher.code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assertIsoDate(voucher.createdAt);
  if (voucher.expiresAt !== null) assertIsoDate(voucher.expiresAt);
}

async function main(): Promise<void> {
  console.log(`[test API] ${API_URL}\n`);

  console.log("Checking authentication...");
  await expectProblem(
    () => publicClient.vouchers.list(),
    401,
    "authentication_required",
  );
  await expectProblem(
    () => publicClient.vouchers.claim(UNKNOWN_CODE),
    401,
    "authentication_required",
  );

  console.log("Listing vouchers...");
  const vouchers = await client.vouchers.list();
  vouchers.forEach(assertVoucher);

  console.log("Checking unknown codes and vouchers...");
  await expectProblem(
    () => publicClient.vouchers.preview(UNKNOWN_CODE),
    404,
    "voucher_invalid",
  );
  await expectProblem(
    () => client.vouchers.claim(UNKNOWN_CODE),
    404,
    "voucher_invalid",
  );
  await expectProblem(
    () => client.vouchers.update(UNKNOWN_VOUCHER_ID, { archived: true }),
    404,
    "voucher_invalid",
  );
  await expectProblem(
    () => client.vouchers.rotateCode(UNKNOWN_VOUCHER_ID),
    404,
    "voucher_invalid",
  );

  console.log("\n✅ SDK voucher route smoke tests passed.");
}

runSmokeTest(main, async () => {});
