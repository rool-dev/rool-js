import { RoolAuthUnavailableError } from "./auth-base.js";
import { RoolFileError, type MachineFileInfo, type MachineFilePath } from "./files.js";

export type FileDepth = "0" | "1" | "infinity";
export type SyncUpdate = { path: MachineFilePath; info: MachineFileInfo | null };
export type SyncReport = { status: "ok"; token: string; updates: SyncUpdate[] } | { status: "invalid" };

type Scope = {
  path: MachineFilePath;
  depth: FileDepth;
  entries: Map<MachineFilePath, MachineFileInfo>;
  listeners: Set<(scope: Scope) => void>;
  controller: AbortController;
  request: AbortController | null;
  updates: SyncUpdate[];
  loading: boolean;
  error: unknown;
};

function contains(root: string, path: string): boolean {
  return path === root || path.startsWith(root === "/" ? "/" : `${root}/`);
}

function inScope(scope: Scope, path: string): boolean {
  if (path === scope.path) return true;
  if (scope.depth === "0" || !contains(scope.path, path)) return false;
  return scope.depth === "infinity" || path.slice(scope.path === "/" ? 1 : scope.path.length + 1).indexOf("/") === -1;
}

function apply(scope: Scope, entries: Map<MachineFilePath, MachineFileInfo>, updates: SyncUpdate[]): void {
  for (const update of updates) {
    if (update.info) {
      if (inScope(scope, update.path)) entries.set(update.path, update.info);
      if (update.info.kind === "directory") continue;
    }
    for (const path of entries.keys()) {
      if (contains(update.path, path) && (!update.info || path !== update.path)) entries.delete(path);
    }
  }
}

function retryDelay(error: unknown, delay: number): number {
  return error instanceof RoolAuthUnavailableError || (error instanceof RoolFileError && error.status === 401) ? 60_000 : delay;
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** Exact scopes share snapshots. Overlapping scopes have independent lifetimes. */
export class FileWatches {
  private readonly scopes = new Map<string, Scope>();
  private controller: AbortController | null = null;
  private token: string | null = null;
  private syncError: unknown = null;

  constructor(
    private readonly snapshot: (path: MachineFilePath, depth: FileDepth, signal: AbortSignal) => Promise<MachineFileInfo[]>,
    private readonly changes: (token: string | undefined, signal: AbortSignal, wait?: number) => Promise<SyncReport>,
  ) {}

  watch(path: MachineFilePath, depth: FileDepth, listener: (entries: MachineFileInfo[], loading: boolean, error: unknown, syncError: unknown) => void): () => void {
    const key = `${depth}:${path}`;
    let scope = this.scopes.get(key);
    if (!scope) {
      scope = { path, depth, entries: new Map(), listeners: new Set(), controller: new AbortController(), request: null, updates: [], loading: true, error: null };
      this.scopes.set(key, scope);
    }
    const notify = (value: Scope) => listener(
      structuredClone([...value.entries.values()].sort((a, b) => a.path.localeCompare(b.path))),
      value.loading,
      value.error,
      this.syncError,
    );
    scope.listeners.add(notify);
    notify(scope);
    if (!this.controller) {
      const controller = new AbortController();
      this.controller = controller;
      void this.run(controller);
    } else if ((this.token || this.syncError !== null) && scope.loading && !scope.request) {
      this.load(scope);
    }
    const owned = scope;
    return () => {
      if (!owned.listeners.delete(notify) || owned.listeners.size) return;
      owned.controller.abort();
      owned.request?.abort();
      this.scopes.delete(key);
      if (!this.scopes.size) this.dispose();
    };
  }

  dispose(): void {
    this.controller?.abort();
    this.controller = null;
    this.token = null;
    this.syncError = null;
    for (const scope of this.scopes.values()) {
      scope.controller.abort();
      scope.request?.abort();
      scope.listeners.clear();
    }
    this.scopes.clear();
  }

  private emit(scope: Scope): void {
    for (const listener of [...scope.listeners]) {
      if (scope.listeners.has(listener)) listener(scope);
    }
  }

  private load(scope: Scope, restart = false): void {
    if (scope.controller.signal.aborted || (scope.request && !restart)) return;
    scope.request?.abort();
    const request = new AbortController();
    scope.request = request;
    scope.loading = true;
    scope.error = null;
    this.emit(scope);
    void this.fetchScope(scope, request);
  }

  private async fetchScope(scope: Scope, request: AbortController): Promise<void> {
    const signal = AbortSignal.any([request.signal, scope.controller.signal]);
    let delay = 250;
    while (!signal.aborted) {
      scope.updates = [];
      try {
        let values: MachineFileInfo[];
        try {
          values = await this.snapshot(scope.path, scope.depth, signal);
        } catch (error) {
          if (!(error instanceof RoolFileError && error.status === 404)) throw error;
          values = [];
        }
        if (signal.aborted) return;
        const entries = new Map(values.map(value => [value.path, value]));
        // A delta that arrived during the snapshot wins over the older read.
        apply(scope, entries, scope.updates);
        scope.entries = entries;
        scope.loading = false;
        scope.error = null;
        scope.request = null;
        scope.updates = [];
        this.emit(scope);
        return;
      } catch (error) {
        if (signal.aborted) return;
        scope.error = error;
        scope.loading = false;
        this.emit(scope);
        await pause(retryDelay(error, delay), signal);
        delay = Math.min(delay * 2, 5_000);
      }
    }
  }

  private async run(controller: AbortController): Promise<void> {
    let delay = 250;
    while (!controller.signal.aborted) {
      try {
        const token = this.token;
        // Check for missed changes immediately on reconnect, then resume long polling.
        const recovering = this.syncError !== null;
        const report = await this.changes(token ?? undefined, controller.signal, token && !recovering ? 30 : undefined);
        if (controller.signal.aborted) return;
        if (report.status === "invalid") {
          this.token = null;
          for (const scope of this.scopes.values()) {
            scope.request?.abort();
            scope.request = null;
            scope.loading = true;
            this.emit(scope);
          }
          continue;
        }
        this.token = report.token;
        this.syncError = null;
        if (!token) {
          // Re-read even successful pre-cursor snapshots to cover changes before this cursor.
          for (const scope of this.scopes.values()) this.load(scope, true);
        } else {
          for (const scope of this.scopes.values()) {
            const updates = report.updates.filter(update => inScope(scope, update.path) || contains(update.path, scope.path));
            const reload = updates.some(update => update.info?.kind === "directory" && (
              contains(update.path, scope.path) || (scope.depth === "infinity" && !scope.entries.has(update.path))
            ));
            if (scope.request) scope.updates.push(...updates);
            apply(scope, scope.entries, updates);
            if (updates.length || recovering) this.emit(scope);
            if (reload) this.load(scope, true);
          }
        }
        delay = 250;
      } catch (error) {
        if (controller.signal.aborted) return;
        this.syncError = error;
        for (const scope of this.scopes.values()) {
          // A failed initial REPORT shouldn't block otherwise readable paths.
          if (!this.token && scope.loading && !scope.request) this.load(scope);
          else this.emit(scope);
        }
        await pause(retryDelay(error, delay), controller.signal);
        delay = Math.min(delay * 2, 5_000);
      }
    }
  }
}
