import { WatchedValue } from "./watched-value.js";
import type { RoolWatchingTransport } from "./transport.js";

export interface GrantableAction {
  id: string;
  description: string;
}

export type ApiTokenGrantTarget = "account" | "machine" | "all_machines" | "machines_created_by_token";

export interface ApiTokenGrant {
  /** Account actions, one machine, all account machines, or only machines this token creates. */
  target: ApiTokenGrantTarget;
  machineId: string | null;
  actions: string[];
}

export interface ApiToken {
  id: string;
  name: string;
  createdByUserId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** UTC ISO timestamp, or null for no expiry. Expired tokens remain manageable. */
  expiresAt: string | null;
  /** Revoked tokens cannot authenticate, but retain their secret and stored grants. */
  revoked: boolean;
  /** Use the creator's current machine UID instead of a separate token UID. */
  useCreatorUid: boolean;
  grants: ApiTokenGrant[];
  revision: string;
}

export interface UpdateApiToken {
  name?: string;
  grants?: ApiTokenGrant[];
  /** Future UTC ISO timestamp, null to remove expiry, or omitted to leave unchanged. */
  expiresAt?: string | null;
  /** Disable or restore the token without deleting it. Omit to leave unchanged. */
  revoked?: boolean;
  /** Use the creator's current machine UID. Only the creator can enable this. Omit to leave unchanged. */
  useCreatorUid?: boolean;
  /** Revision from the latest read, covering the name, grants, expiry, revocation and useCreatorUid. */
  revision: string;
}

export interface CreateApiToken {
  name: string;
  grants: ApiTokenGrant[];
  /** Future UTC ISO timestamp. Omit or use null for no expiry. */
  expiresAt?: string | null;
  /** Use the creator's current machine UID instead of a separate token UID. Defaults to false. */
  useCreatorUid?: boolean;
}

export interface CreatedApiToken extends ApiToken {
  secret: string;
  token: string;
}

export interface ApiTokensView {
  readonly tokens: readonly ApiToken[];
  readonly loading: boolean;
  readonly error: unknown;
}

export type ApiTokensListener = (view: ApiTokensView) => void;

export interface AccountApiTokensApi {
  /** Actions a signed-in person may grant to a token for the selected target.
   * Requires human authentication, not an API token. */
  getGrantableActions(options: { machineId?: string; target: ApiTokenGrantTarget }): Promise<GrantableAction[]>;
  watch(listener: ApiTokensListener): () => void;
  list(): Promise<ApiToken[]>;
  get(tokenId: string): Promise<ApiToken>;
  create(input: CreateApiToken): Promise<CreatedApiToken>;
  update(tokenId: string, input: UpdateApiToken): Promise<void>;
  rename(tokenId: string, name: string): Promise<void>;
  /** Disable the token, retaining its secret, grants and private files, subject to expiry. */
  revoke(tokenId: string, revision: string): Promise<void>;
  /** Restore the same secret, rechecking editor and creator authority. Expiry still applies. */
  restore(tokenId: string, revision: string): Promise<void>;
  /** Permanently delete the token. Use this instead of revocation for compromised secrets. */
  delete(tokenId: string): Promise<void>;
}

export class AccountApiTokensClient implements AccountApiTokensApi {
  private readonly path: string;

  private readonly watched: WatchedValue<ApiToken[]>;

  constructor(accountId: string, private readonly accountPath: string, private readonly transport: RoolWatchingTransport) {
    this.path = `${accountPath}/api-tokens`;
    this.watched = new WatchedValue(
      signal => this.load(signal),
      listener => transport.subscribeEvents(listener),
      event => event.type === "acl_changed" ||
        ((event.type === "api_tokens_changed" || event.type === "account_changed") && event.accountId === accountId),
      () => [],
      false,
    );
  }

  async getGrantableActions(options: { machineId?: string; target: ApiTokenGrantTarget }): Promise<GrantableAction[]> {
    const params = new URLSearchParams();
    if (options.machineId !== undefined) params.set("machineId", options.machineId);
    params.set("target", options.target);
    const query = params.size ? `?${params}` : "";
    const { actions } = await this.transport.requestJson<{ actions: GrantableAction[] }>(`${this.accountPath}/grantable-actions${query}`);
    return actions;
  }

  watch(listener: ApiTokensListener): () => void {
    return this.watched.watch(({ value, loading, error }) => listener({ tokens: [...value], loading, error }));
  }

  list(): Promise<ApiToken[]> {
    return this.load();
  }

  private async load(signal?: AbortSignal): Promise<ApiToken[]> {
    const { tokens } = await this.transport.requestJson<{ tokens: ApiToken[] }>(this.path, { signal });
    return tokens;
  }

  get(tokenId: string): Promise<ApiToken> {
    return this.transport.requestJson(this.tokenPath(tokenId));
  }

  create(input: CreateApiToken): Promise<CreatedApiToken> {
    return this.transport.requestJson(this.path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  rename(tokenId: string, name: string): Promise<void> {
    return this.patch(tokenId, { name });
  }

  update(tokenId: string, input: UpdateApiToken): Promise<void> {
    return this.patch(tokenId, input);
  }

  revoke(tokenId: string, revision: string): Promise<void> {
    return this.update(tokenId, { revoked: true, revision });
  }

  restore(tokenId: string, revision: string): Promise<void> {
    return this.update(tokenId, { revoked: false, revision });
  }

  private async patch(tokenId: string, input: { name?: string; grants?: ApiTokenGrant[]; expiresAt?: string | null; revoked?: boolean; useCreatorUid?: boolean; revision?: string }): Promise<void> {
    await this.transport.request(this.tokenPath(tokenId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  async delete(tokenId: string): Promise<void> {
    await this.transport.request(this.tokenPath(tokenId), { method: "DELETE" });
  }

  private tokenPath(tokenId: string): string {
    if (!tokenId) throw new Error("tokenId is required");
    return `${this.path}/${encodeURIComponent(tokenId)}`;
  }
}
