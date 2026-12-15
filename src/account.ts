import { AccountApiTokensClient, type AccountApiTokensApi } from "./api-tokens.js";
import { AccountMcpProvidersClient, type AccountMcpProvidersApi } from "./mcp-providers.js";
import type {
  AccountInvite,
  AccountMachine,
  AccountMachineCreation,
  AccountMember,
  AccountRole,
  CreateAccountInvite,
  CreatedAccountInvite,
  MachineInviteRole,
  MachineCreationResult,
  Providers,
  RoolAccount,
} from "./types.js";
import {
  AccountMachineImagesClient,
  type AccountMachineImagesApi,
} from "./machine-images.js";
import { jsonRequest, type RoolTransport, type RoolWatchingTransport } from "./transport.js";
import { WatchedValue } from "./watched-value.js";

export interface AccountView {
  /** null until first loaded. */
  readonly account: RoolAccount | null;
  readonly loading: boolean;
  readonly error: unknown;
}

export type AccountListener = (view: AccountView) => void;

export interface AccountMachinesApi {
  /** Every machine the account pays for, members or not. Admins only. */
  list(): Promise<AccountMachine[]>;
  /** Create a machine paid for by this account. Requires account.machines.create.
   * API tokens need separate machine grants, for example target: "machines_created_by_token". */
  create(settings: AccountMachineCreation): Promise<MachineCreationResult>;
}

export interface AccountProvidersView {
  /** null until first loaded. */
  readonly providers: Providers | null;
  readonly loading: boolean;
  readonly error: unknown;
}

export type AccountProvidersListener = (view: AccountProvidersView) => void;

export interface AccountProvidersApi {
  /** The account's provider policy, which applies to everyone on its machines, whoever pays. */
  get(): Promise<Providers>;
  /** The policy now and whenever it changes. */
  watch(listener: AccountProvidersListener): () => void;
  /** Admins only; `provider_not_found` for an id that is not switchable. */
  setEnabled(id: string, enabled: boolean): Promise<void>;
}

export interface RoolAccountTransport extends RoolWatchingTransport {
  deleted(): void;
}

export interface AccountMembersApi {
  list(): Promise<AccountMember[]>;
  /** Admins only. An account always keeps one admin. */
  setRole(userId: string, role: AccountRole): Promise<AccountRole>;
  /** Admins only, on any member including themselves; null lifts the cap. */
  setDailyLimit(userId: string, usd: number | null): Promise<number | null>;
  /** An admin removing someone, or a member leaving with their own user id.
   *  The member leaves every machine of the account. The last account admin
   *  cannot leave. Someone leaving their home gets another. */
  remove(userId: string): Promise<void>;
}

export interface AccountInvitesApi {
  list(): Promise<AccountInvite[]>;
  /** Admins only, on any account. */
  create(invite: CreateAccountInvite): Promise<CreatedAccountInvite>;
  revoke(inviteId: string): Promise<void>;
  /** Put an open invite's taker on a machine of the account, or change the role. */
  setMachine(
    inviteId: string,
    machineId: string,
    role: MachineInviteRole,
  ): Promise<void>;
  removeMachine(inviteId: string, machineId: string): Promise<void>;
}

/** An account the user is on the roster of. Members see the roster; its
 *  admins also rename it, see all its machines, and invite. */
export class RoolAccountApi {
  readonly machines: AccountMachinesApi;
  readonly members: AccountMembersApi;
  readonly invites: AccountInvitesApi;
  readonly providers: AccountProvidersApi;
  readonly machineImages: AccountMachineImagesApi;
  readonly apiTokens: AccountApiTokensApi;
  readonly mcpProviders: AccountMcpProvidersApi;
  private readonly path: string;
  private readonly watched: WatchedValue<RoolAccount | null>;

  constructor(
    readonly id: string,
    private readonly transport: RoolAccountTransport,
  ) {
    if (!id) throw new Error("accountId is required");
    this.path = `/v2/accounts/${encodeURIComponent(id)}`;
    this.machines = new AccountMachinesClient(id, this.path, transport);
    this.members = new AccountMembersClient(this.path, transport);
    this.invites = new AccountInvitesClient(this.path, transport);
    this.providers = new AccountProvidersClient(id, this.path, transport);
    this.machineImages = new AccountMachineImagesClient(id, this.path, transport);
    this.apiTokens = new AccountApiTokensClient(this.id, this.path, transport);
    this.mcpProviders = new AccountMcpProvidersClient(this.id, this.path, transport);
    this.watched = new WatchedValue<RoolAccount | null>(
      (signal) => this.transport.requestJson(this.path, { signal }),
      (listener) => transport.subscribeEvents(listener),
      (event) => event.type === "account_changed" && event.accountId === id,
      () => null,
    );
  }

  get(): Promise<RoolAccount> {
    return this.transport.requestJson(this.path);
  }

  /** The account now and whenever its plan, balances, name or roster change. */
  watch(listener: AccountListener): () => void {
    return this.watched.watch(({ value, loading, error }) =>
      listener({ account: value, loading, error }),
    );
  }

  /** Make this account their home, for a signed-in person on its roster
   *  (`account_not_found` otherwise). An account with no subscription is on
   *  Standard while it is someone's home. */
  makeHome(): Promise<RoolAccount> {
    return this.transport.requestJson(`${this.path}/home`, { method: "PUT" });
  }

  /** Returns the updated account, or nothing for a token without account.read. */
  async rename(name: string): Promise<RoolAccount | void> {
    const response = await this.transport.request(this.path, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (response.status === 204) return;
    return response.json();
  }

  /** Delete the account, as one of its admins. Refused while it has machines
   *  or a running subscription; its roster, invites and history go with it,
   *  and its balances are forfeit. Users who had it as home get another. */
  async delete(): Promise<void> {
    await this.transport.request(this.path, { method: "DELETE" });
    this.transport.deleted();
  }

  /** Set, as an admin, the most the account's dollars may refill its credits
   *  by in any 24 hours: null for no limit, 0 for no refilling. */
  setFillLimit(dailyLimitUsd: number | null): Promise<RoolAccount> {
    return this.transport.requestJson(`${this.path}/fill-limit`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimitUsd }),
    });
  }

  /** Move, as an admin, dollars to the account's credits by hand: any amount
   *  the dollar balance covers, past the plan's cap and outside the daily
   *  limit (`invalid_fill_amount` otherwise). */
  fill(usd: number): Promise<RoolAccount> {
    return this.transport.requestJson(`${this.path}/fills`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usd }),
    });
  }
}

class AccountMachinesClient implements AccountMachinesApi {
  constructor(
    private readonly accountId: string,
    private readonly accountPath: string,
    private readonly transport: RoolTransport,
  ) {}

  async list(): Promise<AccountMachine[]> {
    const { machines } = await this.transport.requestJson<{
      machines: AccountMachine[];
    }>(`${this.accountPath}/machines`);
    return machines;
  }

  create(settings: AccountMachineCreation): Promise<MachineCreationResult> {
    return this.transport.requestJson(
      "/v2/machines",
      jsonRequest("POST", { ...settings, accountId: this.accountId }),
    );
  }
}

class AccountProvidersClient implements AccountProvidersApi {
  private readonly path: string;
  private readonly watched: WatchedValue<Providers | null>;

  constructor(
    accountId: string,
    accountPath: string,
    private readonly transport: RoolWatchingTransport,
  ) {
    this.path = `${accountPath}/providers`;
    this.watched = new WatchedValue<Providers | null>(
      (signal) => this.transport.requestJson(this.path, { signal }),
      (listener) => transport.subscribeEvents(listener),
      (event) => event.type === "providers_changed" && event.accountId === accountId,
      () => null,
    );
  }

  get(): Promise<Providers> {
    return this.transport.requestJson(this.path);
  }

  watch(listener: AccountProvidersListener): () => void {
    return this.watched.watch(({ value, loading, error }) =>
      listener({ providers: value, loading, error }),
    );
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.transport.request(
      `${this.path}/${encodeURIComponent(id)}`,
      jsonRequest("PUT", { enabled }),
    );
  }
}

class AccountMembersClient implements AccountMembersApi {
  constructor(
    private readonly accountPath: string,
    private readonly transport: RoolTransport,
  ) {}

  async list(): Promise<AccountMember[]> {
    const { members } = await this.transport.requestJson<{
      members: AccountMember[];
    }>(`${this.accountPath}/members`);
    return members;
  }

  async setRole(userId: string, role: AccountRole): Promise<AccountRole> {
    const result = await this.transport.requestJson<{ role: AccountRole }>(
      `${this.memberPath(userId)}/role`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      },
    );
    return result.role;
  }

  async setDailyLimit(
    userId: string,
    usd: number | null,
  ): Promise<number | null> {
    if (usd !== null && !(Number.isFinite(usd) && usd >= 0))
      throw new Error("usd must be a dollar amount from 0 up, or null");
    const result = await this.transport.requestJson<{
      dailyLimitUsd: number | null;
    }>(`${this.memberPath(userId)}/limit`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimitUsd: usd }),
    });
    return result.dailyLimitUsd;
  }

  async remove(userId: string): Promise<void> {
    await this.transport.request(this.memberPath(userId), { method: "DELETE" });
  }

  private memberPath(userId: string): string {
    return `${this.accountPath}/members/${encodeURIComponent(userId)}`;
  }
}

class AccountInvitesClient implements AccountInvitesApi {
  constructor(
    private readonly accountPath: string,
    private readonly transport: RoolTransport,
  ) {}

  async list(): Promise<AccountInvite[]> {
    const { invites } = await this.transport.requestJson<{
      invites: AccountInvite[];
    }>(`${this.accountPath}/invites`);
    return invites;
  }

  create(invite: CreateAccountInvite): Promise<CreatedAccountInvite> {
    return this.transport.requestJson(`${this.accountPath}/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(invite),
    });
  }

  async revoke(inviteId: string): Promise<void> {
    await this.transport.request(this.invitePath(inviteId), {
      method: "DELETE",
    });
  }

  async setMachine(
    inviteId: string,
    machineId: string,
    role: MachineInviteRole,
  ): Promise<void> {
    await this.transport.request(this.machinePath(inviteId, machineId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
  }

  async removeMachine(inviteId: string, machineId: string): Promise<void> {
    await this.transport.request(this.machinePath(inviteId, machineId), {
      method: "DELETE",
    });
  }

  private invitePath(inviteId: string): string {
    return `${this.accountPath}/invites/${encodeURIComponent(inviteId)}`;
  }

  private machinePath(inviteId: string, machineId: string): string {
    return `${this.invitePath(inviteId)}/machines/${encodeURIComponent(machineId)}`;
  }
}
