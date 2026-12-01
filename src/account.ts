import { AccountApiTokensClient, type AccountApiTokensApi } from "./api-tokens.js";
import type {
  AccountInvite,
  AccountMachine,
  AccountMember,
  AccountRole,
  AutoRecharge,
  CreateAccountInvite,
  CreatedAccountInvite,
  MachineInviteRole,
  Providers,
  RoolAccount,
} from "./types.js";
import {
  AccountMachineImagesClient,
  type AccountMachineImagesApi,
} from "./machine-images.js";
import type { RoolTransport, RoolWatchingTransport } from "./transport.js";

export interface GrantableAction {
  id: string;
  description: string;
}

export interface AccountMembersApi {
  list(): Promise<AccountMember[]>;
  /** Admins only. An account always keeps one admin. */
  setRole(userId: string, role: AccountRole): Promise<AccountRole>;
  /** Admins only, on any member including themselves; null lifts the cap. */
  setDailyLimit(userId: string, usd: number | null): Promise<number | null>;
  /** An admin removing someone, or a member leaving with their own user id.
   *  The member leaves every machine of the account; machines they own there
   *  need another owner first. Someone leaving their home gets another. */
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
  readonly members: AccountMembersApi;
  readonly invites: AccountInvitesApi;
  readonly machineImages: AccountMachineImagesApi;
  readonly apiTokens: AccountApiTokensApi;
  private readonly path: string;

  constructor(
    readonly id: string,
    private readonly transport: RoolWatchingTransport,
  ) {
    if (!id) throw new Error("accountId is required");
    this.path = `/v2/accounts/${encodeURIComponent(id)}`;
    this.members = new AccountMembersClient(this.path, transport);
    this.invites = new AccountInvitesClient(this.path, transport);
    this.machineImages = new AccountMachineImagesClient(id, this.path, transport);
    this.apiTokens = new AccountApiTokensClient(this.id, this.path, transport);
  }

  async getGrantableActions(options: { machineId?: string } = {}): Promise<GrantableAction[]> {
    const query = options.machineId === undefined ? "" : `?${new URLSearchParams({ machineId: options.machineId })}`;
    const { actions } = await this.transport.requestJson<{ actions: GrantableAction[] }>(`${this.path}/grantable-actions${query}`);
    return actions;
  }

  get(): Promise<RoolAccount> {
    return this.transport.requestJson(this.path);
  }

  /** Make this account their home, for a signed-in person on its roster
   *  (`account_not_found` otherwise). An account with no subscription is on
   *  Standard while it is someone's home. */
  makeHome(): Promise<RoolAccount> {
    return this.transport.requestJson(`${this.path}/home`, { method: "PUT" });
  }

  /** @deprecated Signing up through an invite no longer leaves a home account
   *  on plan `none`, the only plan this works on. */
  startPersonalPlan(): Promise<RoolAccount> {
    return this.transport.requestJson(`${this.path}/personal-plan`, {
      method: "POST",
    });
  }

  /** The account's provider policy, which applies to everyone on its machines, whoever pays. */
  getProviders(): Promise<Providers> {
    return this.transport.requestJson(`${this.path}/providers`);
  }

  /** Admins only; `provider_not_found` for an id that is not switchable. */
  async setProviderEnabled(id: string, enabled: boolean): Promise<void> {
    await this.transport.request(
      `${this.path}/providers/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      },
    );
  }

  rename(name: string): Promise<RoolAccount> {
    return this.transport.requestJson(this.path, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
  }

  /** Delete the account, as one of its admins. Refused while it has machines
   *  or a running subscription; its roster, invites and history go with it,
   *  and its balances are forfeit. Users who had it as home get another. */
  async delete(): Promise<void> {
    await this.transport.request(this.path, { method: "DELETE" });
  }

  /** A Stripe Checkout URL where an admin adds whole dollars to the
   *  account's dollar balance, in the range of `Pricing.dollars.topUp`, tax
   *  on top. Paying saves the card for auto-recharge, except where Stripe
   *  sells as merchant of record. */
  async topUp(amountUsd: number): Promise<string> {
    const { url } = await this.transport.requestJson<{ url: string }>(
      `${this.path}/top-ups`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountUsd }),
      },
    );
    return url;
  }

  /** Turn the account's auto-recharge on, or change it, as an admin. It charges
   *  the card of the last top-up (`no_saved_card` before there is one). */
  setAutoRecharge({
    thresholdUsd,
    amountUsd,
  }: AutoRecharge): Promise<RoolAccount> {
    return this.transport.requestJson(`${this.path}/auto-recharge`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thresholdUsd, amountUsd }),
    });
  }

  async stopAutoRecharge(): Promise<void> {
    await this.transport.request(`${this.path}/auto-recharge`, {
      method: "DELETE",
    });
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

  /** Every machine the account pays for, members or not. Admins only. */
  async listMachines(): Promise<AccountMachine[]> {
    const { machines } = await this.transport.requestJson<{
      machines: AccountMachine[];
    }>(`${this.path}/machines`);
    return machines;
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
