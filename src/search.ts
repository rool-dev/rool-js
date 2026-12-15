import { shellCommand } from "./exec.js";
import type { RoolMachine } from "./machine.js";

/** Search within one machine. Results reflect current readable files, not a saved index. */
export type MachineSearchType = "conversations" | "files" | "objects";
export interface MachineSearchOptions {
  query: string;
  /** Omit to search every category. */
  types?: readonly MachineSearchType[];
  limit?: number;
  /** Continue a previous page using the same query and types. */
  cursor?: string;
  signal?: AbortSignal;
}
interface SearchResultBase {
  path: string;
  title: string;
  snippet: string;
  modifiedAt: string;
  score: number;
}
export type MachineSearchResult =
  | (SearchResultBase & {
      type: "conversations";
      agentId: string;
      conversationId: string;
      turnId?: string;
    })
  | (SearchResultBase & { type: "files" })
  | (SearchResultBase & { type: "objects"; collection: string });
export interface MachineSearchPage {
  results: MachineSearchResult[];
  nextCursor: string | null;
  /** Some content exceeded the scan time, size or supported-content limits. */
  incomplete: boolean;
}
const TYPES = ["conversations", "files", "objects"] as const;

export async function machineSearch(
  exec: RoolMachine["exec"],
  options: MachineSearchOptions,
): Promise<MachineSearchPage> {
  options.signal?.throwIfAborted();
  if (typeof options.query !== "string") invalid("Provide a search query.");
  const query = options.query.trim();
  if (!query || [...query].length > 200 || query.split(/\s+/u).length > 12)
    invalid("Use 1–200 characters and at most 12 words.");
  const types = options.types === undefined ? [...TYPES] : [...options.types];
  if (!types.length || types.length > 3 || new Set(types).size !== types.length || types.some(type => !TYPES.includes(type)))
    invalid("Choose conversations, files, or objects.");
  types.sort();
  const limit = options.limit ?? 30;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalid("Limit must be between 1 and 100.");
  // Keep the legacy cursor format so saved pages can continue across SDK upgrades.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([query, types])));
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
  let offset = 0;
  if (options.cursor) {
    if (typeof options.cursor !== "string" || options.cursor.length > 200) invalid("Invalid cursor.");
    let cursor: unknown;
    try {
      cursor = JSON.parse(atob(options.cursor.replaceAll("-", "+").replaceAll("_", "/")));
    } catch {
      invalid("Invalid cursor.");
    }
    if (!isObject(cursor) || cursor.query !== fingerprint || !Number.isInteger(cursor.offset) ||
      Number(cursor.offset) < 1 || Number(cursor.offset) > 1000) invalid("This cursor does not match the search.");
    offset = Number(cursor.offset);
  }
  const result = await exec({
    command: shellCommand([
      "/usr/lib/rool/rool-tool", "machine-search", "-types", types.join(","),
      "-limit", String(limit), "-offset", String(offset), "--", query,
    ]),
    timeoutMs: 10_000,
    signal: options.signal,
  });
  if (result.exitCode !== 0) throw new Error(`Machine search failed: ${result.stderr.trim()}`);
  const response: unknown = JSON.parse(result.stdout);
  if (!isObject(response) || !Array.isArray(response.results) || !response.results.every(isSearchResult) ||
    typeof response.hasMore !== "boolean" || typeof response.incomplete !== "boolean")
    throw new Error("Machine search returned invalid JSON");
  return {
    results: response.results,
    incomplete: response.incomplete,
    nextCursor: response.hasMore
      ? btoa(JSON.stringify({ query: fingerprint, offset: offset + response.results.length })).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
      : null,
  };
}

function invalid(detail: string): never {
  throw new Error(detail);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSearchResult(value: unknown): value is MachineSearchResult {
  if (!isObject(value) || typeof value.path !== "string" || typeof value.title !== "string" ||
    typeof value.snippet !== "string" || typeof value.modifiedAt !== "string" || typeof value.score !== "number" || !Number.isFinite(value.score)) return false;
  switch (value.type) {
    case "files": return true;
    case "objects": return typeof value.collection === "string";
    case "conversations": return typeof value.agentId === "string" && typeof value.conversationId === "string" &&
      (value.turnId === undefined || typeof value.turnId === "string");
    default: return false;
  }
}
