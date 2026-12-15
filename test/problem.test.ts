import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolProblem, throwProblemResponse } from "../src/problem.js";

function problem(code: string): RoolProblem {
  return new RoolProblem({
    type: "about:blank",
    title: "t",
    status: 403,
    code,
    detail: "d",
  });
}

test("renamed codes read the same from the current and the future server", () => {
  assert.equal(problem("account_suspended").code, "user_suspended");
  assert.equal(problem("user_suspended").code, "user_suspended");
  assert.equal(problem("account_access_required").code, "plan_required");
  assert.equal(problem("plan_required").code, "plan_required");
  assert.equal(problem("machine_not_found").code, "machine_not_found");
});

test("throwProblemResponse normalizes legacy error JSON and non-JSON responses", async () => {
  await assert.rejects(
    throwProblemResponse(
      new Response(JSON.stringify({ error: "No billing account found", code: "subscription_expired" }), {
        status: 410,
        statusText: "Gone",
        headers: { "Content-Type": "application/json" },
      }),
    ),
    (error: unknown) =>
      error instanceof RoolProblem &&
      error.status === 410 &&
      error.code === "subscription_expired" &&
      error.detail === "No billing account found" &&
      error.message === "No billing account found",
  );

  await assert.rejects(
    throwProblemResponse(new Response("Bad Gateway", { status: 502, statusText: "Bad Gateway" })),
    (error: unknown) =>
      error instanceof RoolProblem &&
      error.status === 502 &&
      error.code === "request_failed" &&
      error.detail === "Bad Gateway",
  );
});
