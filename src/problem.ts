import type { RoolProblemDetails } from "./types.js";

// Codes the server will rename once every client is on 2.2.0; callers see the
// new name from both the current and the future server.
const RENAMED_CODES: Record<string, string> = {
  account_suspended: "user_suspended",
  account_access_required: "plan_required",
};

export class RoolProblem extends Error {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly detail: string;

  constructor(problem: RoolProblemDetails) {
    super(problem.detail);
    this.name = "RoolProblem";
    this.type = problem.type;
    this.title = problem.title;
    this.status = problem.status;
    this.code = RENAMED_CODES[problem.code] ?? problem.code;
    this.detail = problem.detail;
  }
}

// The auth server sends { error } rather than the API's problem document.
export async function throwIfRefreshSuspended(response: Response): Promise<void> {
  if (response.status !== 403) return;
  const body = await response.json().catch(() => null);
  if (body?.error !== "account_suspended") return;
  throw new RoolProblem({
    type: "https://docs.rool.dev/sdk/#problem-account_suspended",
    title: "Account suspended",
    status: 403,
    code: "account_suspended",
    detail: "Account suspended",
  });
}

export async function throwProblemResponse(response: Response): Promise<never> {
  const body = (await response.json().catch(() => ({}))) as Partial<RoolProblemDetails> & { error?: unknown };
  throw new RoolProblem({
    type: typeof body.type === "string" ? body.type : "about:blank",
    title: typeof body.title === "string" ? body.title : response.statusText,
    status: typeof body.status === "number" ? body.status : response.status,
    code: typeof body.code === "string" ? body.code : "request_failed",
    detail:
      typeof body.detail === "string"
        ? body.detail
        : typeof body.error === "string"
          ? body.error
          : response.statusText || `Request failed (${response.status})`,
  });
}
