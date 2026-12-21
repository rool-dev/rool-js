import { WatchedValue } from "./watched-value.js";
import type { RoolWatchingTransport } from "./transport.js";
import type {
  AccountMcpProvider,
  AccountMcpProviderList,
  CreateAccountMcpProvider,
  UpdateAccountMcpProvider,
} from "./types.js";

export interface AccountMcpProvidersView {
  readonly providers: readonly AccountMcpProvider[];
  readonly oauthRedirectUri?: string;
  readonly oauthClientMetadataUrl?: string;
  readonly loading: boolean;
  readonly error: unknown;
}

export type AccountMcpProvidersListener = (view: AccountMcpProvidersView) => void;

export interface AccountMcpProvidersApi {
  list(): Promise<AccountMcpProviderList>;
  watch(listener: AccountMcpProvidersListener): () => void;
  get(providerId: string): Promise<AccountMcpProvider>;
  /** Admins only. Requires human authentication. */
  create(input: CreateAccountMcpProvider): Promise<AccountMcpProvider>;
  /** Admins only. Requires human authentication. Supports secret rotation without recreating connections. */
  update(providerId: string, input: UpdateAccountMcpProvider): Promise<AccountMcpProvider>;
  /** Admins only. Deletes the provider and any machine connections created from it. */
  remove(providerId: string): Promise<void>;
}

export class AccountMcpProvidersClient implements AccountMcpProvidersApi {
  private readonly path: string;
  private readonly watched: WatchedValue<AccountMcpProviderList>;

  constructor(
    accountId: string,
    accountPath: string,
    private readonly transport: RoolWatchingTransport,
  ) {
    this.path = `${accountPath}/mcp-providers`;
    this.watched = new WatchedValue<AccountMcpProviderList>(
      (signal) => this.load(signal),
      (listener) => transport.subscribeEvents(listener),
      (event) =>
        event.type === "acl_changed" ||
        ((event.type === "mcp_providers_changed" || event.type === "account_changed") &&
          event.accountId === accountId),
      () => ({ providers: [] }),
      false,
    );
  }

  list(): Promise<AccountMcpProviderList> {
    return this.load();
  }

  watch(listener: AccountMcpProvidersListener): () => void {
    return this.watched.watch(({ value, loading, error }) =>
      listener({
        providers: [...value.providers],
        ...(value.oauthRedirectUri ? { oauthRedirectUri: value.oauthRedirectUri } : {}),
        ...(value.oauthClientMetadataUrl ? { oauthClientMetadataUrl: value.oauthClientMetadataUrl } : {}),
        loading,
        error,
      }),
    );
  }

  get(providerId: string): Promise<AccountMcpProvider> {
    return this.transport.requestJson(this.providerPath(providerId));
  }

  create(input: CreateAccountMcpProvider): Promise<AccountMcpProvider> {
    return this.transport.requestJson(this.path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  update(providerId: string, input: UpdateAccountMcpProvider): Promise<AccountMcpProvider> {
    return this.transport.requestJson(this.providerPath(providerId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  async remove(providerId: string): Promise<void> {
    await this.transport.request(this.providerPath(providerId), { method: "DELETE" });
  }

  private load(signal?: AbortSignal): Promise<AccountMcpProviderList> {
    return this.transport.requestJson(this.path, { signal });
  }

  private providerPath(providerId: string): string {
    return `${this.path}/${encodeURIComponent(providerId)}`;
  }
}
