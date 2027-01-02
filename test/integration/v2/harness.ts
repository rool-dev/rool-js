import assert from "node:assert/strict";
import {
  RoolClient,
  RoolProblem,
  roolSdkVersion,
  type AccountMachineCreation,
  type MachineFiles,
  type MachineFilePath,
  type MachineDirectoryView,
  type MachineSummary,
} from "../../../src/index.js";
import { createTestAuth, type TestAuthProfile } from "./auth.js";

export const API_URL = (
  process.env.ROOL_TEST_API_URL ?? "http://localhost:1357"
).replace(/\/+$/, "");

export function createCheckedFetch(authenticated = true): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("X-Rool-SDK-Name"), "@rool-dev/sdk");
    assert.equal(headers.get("X-Rool-SDK-Version"), roolSdkVersion);
    if (authenticated) {
      assert.equal(headers.get("Authorization")?.startsWith("Bearer "), true);
    } else {
      assert.equal(headers.has("Authorization"), false);
    }
    return fetch(input, { ...init, headers });
  };
}

export function createTestClient(
  profile: TestAuthProfile | null = "primary",
  fetchRequest = createCheckedFetch(profile !== null),
): RoolClient {
  const auth = profile ? createTestAuth(API_URL, profile) : null;
  return new RoolClient({
    apiUrl: API_URL,
    getTokens: auth?.getTokens,
    onAuthInvalidated: auth?.logout,
    fetch: fetchRequest,
  });
}

export async function createHomeMachine(
  client: RoolClient,
  settings: Omit<AccountMachineCreation, "memoryMib"> & { memoryMib?: number },
): Promise<MachineSummary> {
  const home = (await client.listAccounts()).find((account) => account.home);
  assert(home, "Signed-in user must have a home account");
  const created = await client.account(home.id).machines.create({ memoryMib: 512, ...settings });
  assert("name" in created, "Human creation returns a machine summary");
  return created;
}

export class MachineCleanup {
  private readonly machineIds = new Set<string>();

  constructor(private readonly client: RoolClient) {}

  track<T extends { id: string }>(machine: T): T {
    this.machineIds.add(machine.id);
    return machine;
  }

  forget(machineId: string): void {
    this.machineIds.delete(machineId);
  }

  async cleanup(): Promise<void> {
    for (const machineId of [...this.machineIds]) {
      const machine = this.client.machine(machineId);
      try {
        await machine.delete();
      } catch (error) {
        if (!(error instanceof RoolProblem) || error.status !== 404)
          throw error;
      }
      this.machineIds.delete(machineId);
    }
  }
}

export function observeDirectory(files: MachineFiles, path: MachineFilePath, options: { recursive?: boolean } = {}) {
  let current: MachineDirectoryView = { directory: null, entries: [], loading: true, error: null };
  const stop = files.watchDirectory(path, view => { current = view; }, options);
  return {
    stop,
    get current() { return current; },
    get(path: MachineFilePath) { return current.directory?.path === path ? current.directory : current.entries.find(entry => entry.path === path); },
    etag(path: MachineFilePath) { return this.get(path)?.etag; },
  };
}

export async function waitForFileTree(
  _files: MachineFiles,
  predicate: () => boolean,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for a file view");
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

export function runSmokeTest(
  main: () => Promise<void>,
  cleanup: () => Promise<void>,
): void {
  main()
    .then(cleanup)
    .catch(async (error) => {
      console.error(
        "\n❌ FAILED:",
        error instanceof Error ? error.message : error,
      );
      try {
        await cleanup();
      } catch (cleanupError) {
        console.error(
          "Cleanup failed:",
          cleanupError instanceof Error ? cleanupError.message : cleanupError,
        );
      }
      process.exitCode = 1;
    });
}
