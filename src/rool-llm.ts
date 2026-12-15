import type { RoolMachine } from "./machine.js";
import { shellCommand } from "./exec.js";

export const VALID_AGENT_NAME = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;

// rool-llm reports structured failures on the last line of stderr.
// Keep its code for conversation control flow, without translating it into HTTP errors.
export async function runRoolLlm(
  exec: RoolMachine["exec"],
  args: string[],
  options: { signal?: AbortSignal; stdin?: string } = {},
): Promise<string> {
  const result = await exec({ command: shellCommand(["/usr/lib/rool/runners/rool-llm", ...args]), signal: options.signal, stdin: options.stdin });
  if (result.exitCode === 0) return result.stdout;
  let failure: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(result.stderr.trim().split("\n").at(-1) ?? "");
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) failure = parsed as Record<string, unknown>;
  } catch {}
  throw Object.assign(new Error(result.stderr.trim() || `rool-llm exited with code ${result.exitCode}`), {
    code: typeof failure.code === "string" ? failure.code : undefined,
  });
}
