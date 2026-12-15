import type { RoolTransport } from "./transport.js";
import type {
  AccountInvitePreview,
  AccountInviteRedemption,
  InviteRedemption,
  MachineInvitePreview,
} from "./types.js";

export interface MachineInviteRedemptionApi {
  preview(token: string): Promise<MachineInvitePreview>;
  redeem(token: string): Promise<InviteRedemption>;
}

export interface AccountInviteRedemptionApi {
  preview(token: string): Promise<AccountInvitePreview>;
  redeem(token: string): Promise<AccountInviteRedemption>;
}

export interface RoolInvitesApi {
  readonly machine: MachineInviteRedemptionApi;
  readonly account: AccountInviteRedemptionApi;
}

export class RoolInvitesClient implements RoolInvitesApi {
  readonly machine: MachineInviteRedemptionApi;
  readonly account: AccountInviteRedemptionApi;

  constructor(transport: RoolTransport) {
    this.machine = {
      preview: (token) =>
        transport.requestJson(`/v2/invites/${encodeURIComponent(token)}`),
      redeem: (token) =>
        transport.requestJson(
          `/v2/invites/${encodeURIComponent(token)}/redemption`,
          { method: "POST" },
        ),
    };
    this.account = {
      preview: (token) =>
        transport.requestJson(
          `/v2/account-invites/${encodeURIComponent(token)}`,
        ),
      redeem: (token) =>
        transport.requestJson(
          `/v2/account-invites/${encodeURIComponent(token)}/redemption`,
          { method: "POST" },
        ),
    };
  }
}
