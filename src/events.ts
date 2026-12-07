import { RoolAuthUnavailableError } from "./auth-base.js";
import { RoolProblem } from "./problem.js";
import type { RoolSession } from "./types.js";

export type RoolUserEvent =
  | { type: "maintenance"; message: string; timestamp: number }
  | { type: "acl_changed"; timestamp: number }
  | { type: "api_tokens_changed"; accountId: string; timestamp: number }
  | { type: "account_changed"; accountId: string; timestamp: number }
  | { type: "profile_changed"; timestamp: number }
  | { type: "email_access_changed"; timestamp: number }
  | { type: "user_app_data_changed"; timestamp: number }
  | { type: "providers_changed"; accountId: string; timestamp: number }
  | { type: "mcp_providers_changed"; accountId: string; timestamp: number }
  | { type: "machines_changed"; machineId: string; timestamp: number }
  | { type: "machine_members_changed"; machineId: string; timestamp: number }
  | { type: "mcp_connections_changed"; machineId: string; timestamp: number }
  | {
      type: "conversation_changed";
      machineId: string;
      agentId: string;
      conversationId: string;
      timestamp: number;
    };

export type RoolClientEvent =
  { type: "session"; session: RoolSession } | RoolUserEvent;

export interface RoolEvents {
  readonly error: unknown;
  subscribe(listener: (event: RoolClientEvent) => void): () => void;
}

interface RoolEventsTransport {
  poll(syncToken: string, signal: AbortSignal): Promise<Response>;
  getSession(): Promise<RoolSession>;
}

interface SyncReport {
  syncToken: string;
  events: RoolUserEvent[];
}

const POLL_TIMEOUT_MS = 55_000;
const RETRY_MAX_MS = 5_000;
// Auth failures don't heal on their own — a fresh sign-in or a recovered auth
// server is needed — so back off much further than for transient errors.
const AUTH_RETRY_MS = 60_000;

class SyncRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SyncRequestError";
  }
}

function isAuthShaped(error: unknown): boolean {
  if (error instanceof RoolAuthUnavailableError) return true;
  const status =
    error instanceof SyncRequestError || error instanceof RoolProblem
      ? error.status
      : null;
  return status === 401;
}

export function createRoolEvents(transport: RoolEventsTransport): RoolEvents {
  return new RoolEventPoller(transport);
}

class RoolEventPoller implements RoolEvents {
  private readonly listeners = new Set<(event: RoolClientEvent) => void>();
  private readonly maintenanceMessages = new Set<string>();
  private abortController: AbortController | null = null;
  private currentError: unknown = null;

  constructor(private readonly transport: RoolEventsTransport) {}

  get error(): unknown {
    return this.currentError;
  }

  subscribe(listener: (event: RoolClientEvent) => void): () => void {
    this.listeners.add(listener);
    if (!this.abortController) this.start();

    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  }

  private start(): void {
    const abortController = new AbortController();
    this.abortController = abortController;
    void this.run(abortController.signal);
  }

  private stop(): void {
    this.abortController?.abort();
    this.abortController = null;
    this.currentError = null;
  }

  private async run(signal: AbortSignal): Promise<void> {
    let session = await this.loadSession(signal);
    if (!session) return;
    let syncToken = session.syncToken;
    let retryMs = 250;

    while (!signal.aborted) {
      try {
        const response = await this.poll(syncToken, signal);
        if (response.status === 409) {
          await response.arrayBuffer();
          session = await this.transport.getSession();
          if (signal.aborted) return;
          syncToken = session.syncToken;
          this.emit({ type: "session", session });
          this.currentError = null;
          retryMs = 250;
          continue;
        }
        if (!response.ok) {
          const body = await response.text();
          throw new SyncRequestError(
            response.status,
            `Event request failed: ${response.status} ${response.statusText}: ${body}`,
          );
        }

        const report = parseSyncReport(await response.json());
        if (signal.aborted) return;
        for (const event of report.events) this.emit(event);
        syncToken = report.syncToken;
        this.currentError = null;
        retryMs = 250;
      } catch (error) {
        if (signal.aborted) return;
        this.currentError = error;
        await abortableDelay(
          isAuthShaped(error) ? AUTH_RETRY_MS : retryMs,
          signal,
        );
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
      }
    }
  }

  private async loadSession(signal: AbortSignal): Promise<RoolSession | null> {
    let retryMs = 250;
    while (!signal.aborted) {
      try {
        const session = await this.transport.getSession();
        if (signal.aborted) return null;
        this.emit({ type: "session", session });
        this.currentError = null;
        return session;
      } catch (error) {
        if (signal.aborted) return null;
        this.currentError = error;
        await abortableDelay(
          isAuthShaped(error) ? AUTH_RETRY_MS : retryMs,
          signal,
        );
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
      }
    }
    return null;
  }

  private async poll(
    syncToken: string,
    signal: AbortSignal,
  ): Promise<Response> {
    const pollController = new AbortController();
    const stop = () => pollController.abort();
    signal.addEventListener("abort", stop, { once: true });
    const timeout = setTimeout(stop, POLL_TIMEOUT_MS);

    try {
      return await this.transport.poll(syncToken, pollController.signal);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
    }
  }

  private emit(event: RoolClientEvent): void {
    if (event.type === "maintenance" && !this.maintenanceMessages.has(event.message)) {
      this.maintenanceMessages.add(event.message);
      console.warn(event.message);
    }
    for (const listener of this.listeners) listener(event);
  }
}

function parseSyncReport(value: unknown): SyncReport {
  if (
    !isObject(value) ||
    typeof value.syncToken !== "string" ||
    !Array.isArray(value.events)
  ) {
    throw new Error("Invalid event response");
  }
  return {
    syncToken: value.syncToken,
    events: value.events
      .map(parseSyncEvent)
      .filter((event): event is RoolUserEvent => event !== null),
  };
}

// Unknown types are dropped, not thrown: a newer server may emit events this
// build has no use for, and a throw here would stall the poll loop.
function parseSyncEvent(value: unknown): RoolUserEvent | null {
  if (!isObject(value)) throw new Error("Invalid event");
  switch (value.type) {
    case "maintenance":
    case "acl_changed":
    case "api_tokens_changed":
    case "account_changed":
    case "profile_changed":
    case "email_access_changed":
    case "user_app_data_changed":
    case "providers_changed":
    case "machines_changed":
    case "machine_members_changed":
    case "mcp_connections_changed":
    case "conversation_changed":
      break;
    default:
      return null;
  }
  if (typeof value.timestamp !== "number") throw new Error("Invalid event");
  if (value.type === "maintenance" && typeof value.message === "string") {
    return { type: value.type, message: value.message, timestamp: value.timestamp };
  }
  if (
    (value.type === "account_changed" || value.type === "providers_changed" || value.type === "api_tokens_changed") &&
    typeof value.accountId === "string"
  ) {
    return {
      type: value.type,
      accountId: value.accountId,
      timestamp: value.timestamp,
    };
  }
  if (
    value.type === "acl_changed" ||
    value.type === "profile_changed" ||
    value.type === "email_access_changed" ||
    value.type === "user_app_data_changed"
  ) {
    return { type: value.type, timestamp: value.timestamp };
  }
  if (
    (value.type === "machines_changed" ||
      value.type === "machine_members_changed" ||
      value.type === "mcp_connections_changed") &&
    typeof value.machineId === "string"
  ) {
    return {
      type: value.type,
      machineId: value.machineId,
      timestamp: value.timestamp,
    };
  }
  if (
    value.type === "conversation_changed" &&
    typeof value.machineId === "string" &&
    typeof value.agentId === "string" &&
    typeof value.conversationId === "string"
  ) {
    return {
      type: value.type,
      machineId: value.machineId,
      agentId: value.agentId,
      conversationId: value.conversationId,
      timestamp: value.timestamp,
    };
  }
  return null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function abortableDelay(
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> {
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });

    function finish(): void {
      clearTimeout(timeout);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}
