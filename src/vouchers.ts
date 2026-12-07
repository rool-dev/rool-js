import { jsonRequest, type RoolTransport } from "./transport.js";
import type {
  Voucher,
  VoucherClaimResult,
  VoucherPreview,
  VoucherUpdate,
} from "./types.js";

export interface RoolVouchersApi {
  /** List the current user's claimed and unclaimed vouchers. */
  list(): Promise<Voucher[]>;
  /** Look up a voucher by its code without claiming it. */
  preview(code: string): Promise<VoucherPreview>;
  /** Claim a voucher for the user's home account. */
  claim(code: string): Promise<VoucherClaimResult>;
  /** Set or clear a voucher's note, or change its archived state. */
  update(voucherId: string, changes: VoucherUpdate): Promise<Voucher>;
  /** Mint a new code for an unclaimed voucher. */
  rotateCode(voucherId: string): Promise<Voucher>;
}

export class RoolVouchersClient implements RoolVouchersApi {
  constructor(private readonly transport: RoolTransport) {}

  async list(): Promise<Voucher[]> {
    const { vouchers } = await this.transport.requestJson<{
      vouchers: Voucher[];
    }>("/v2/me/vouchers");
    return vouchers;
  }

  preview(code: string): Promise<VoucherPreview> {
    return this.transport.requestJson(`/v2/vouchers/${encodeURIComponent(code)}`);
  }

  claim(code: string): Promise<VoucherClaimResult> {
    return this.transport.requestJson(
      `/v2/vouchers/${encodeURIComponent(code)}/claim`,
      { method: "POST" },
    );
  }

  update(voucherId: string, changes: VoucherUpdate): Promise<Voucher> {
    return this.transport.requestJson(
      `/v2/me/vouchers/${encodeURIComponent(voucherId)}`,
      jsonRequest("PATCH", changes),
    );
  }

  rotateCode(voucherId: string): Promise<Voucher> {
    return this.transport.requestJson(
      `/v2/me/vouchers/${encodeURIComponent(voucherId)}/code`,
      { method: "POST" },
    );
  }
}
