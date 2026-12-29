import type { RoolMachine } from "./machine.js";
import type { MachineStorage } from "./types.js";

export async function machineStorage(execv: RoolMachine["execv"], options: { signal?: AbortSignal }): Promise<MachineStorage> {
  // Above rool-tool's own 60 s wait for a cold walk of a large disk.
  const result = await execv(["/usr/lib/rool/rool-tool", "disk-usage"], {
    timeoutMs: 70_000,
    signal: options.signal,
  });
  if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout || "Machine storage details failed");
  const status: unknown = JSON.parse(result.stdout);
  if (!isObject(status) || !Number.isSafeInteger(status.used_bytes) ||
    !Number.isSafeInteger(status.quota_bytes) || !Number.isSafeInteger(status.limit_bytes) ||
    (status.grace_ends_at !== undefined && !Number.isSafeInteger(status.grace_ends_at)) ||
    !isObject(status.areas)) throw new Error("Machine storage details returned invalid JSON");
  const areas = {} as MachineStorage["areas"];
  for (const area of ["files", "conversations", "objects", "home", "other"] as const) {
    const bytes = status.areas[area];
    if (!Number.isSafeInteger(bytes)) throw new Error("Machine storage details returned invalid JSON");
    areas[area] = bytes as number;
  }
  const limit = status.limit_bytes as number;
  return {
    usedBytes: status.used_bytes as number,
    quotaBytes: status.quota_bytes as number,
    limitBytes: limit,
    planBytes: limit,
    availableBytes: Math.max(limit - (status.used_bytes as number), 0),
    graceEndsAt: status.grace_ends_at ? new Date((status.grace_ends_at as number) * 1000).toISOString() : null,
    areas,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
