import { EmailAccessClient, type EmailAccessApi } from "./email-access.js";
import { jsonRequest, type RoolTransport, type RoolWatchingTransport } from "./transport.js";
import type { RoolUser, UserAppData, UserProfile } from "./types.js";

export interface UserProfileApi {
  get(): Promise<UserProfile>;
  replace(profile: UserProfile): Promise<UserProfile>;
}

export interface UserAppDataApi {
  get(): Promise<UserAppData>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface RoolUserApi {
  readonly profile: UserProfileApi;
  readonly appData: UserAppDataApi;
  readonly emailAccess: EmailAccessApi;
  get(): Promise<RoolUser>;
  /** Starts deletion of the signed-in user and the accounts only they belong to. */
  delete(): Promise<void>;
}

export class RoolUserClient implements RoolUserApi {
  readonly profile: UserProfileApi;
  readonly appData: UserAppDataApi;
  readonly emailAccess: EmailAccessApi;

  constructor(private readonly transport: RoolWatchingTransport) {
    this.profile = new UserProfileClient(transport);
    this.appData = new UserAppDataClient(transport);
    this.emailAccess = new EmailAccessClient(transport);
  }

  async get(): Promise<RoolUser> {
    const { id, email, photoUrl, totalCreditsUsed, createdAt, lastActivity } =
      await this.transport.requestJson<RoolUser>("/v2/me");
    return { id, email, photoUrl, totalCreditsUsed, createdAt, lastActivity };
  }

  async delete(): Promise<void> {
    await this.transport.request("/v2/me", { method: "DELETE" });
  }
}

class UserProfileClient implements UserProfileApi {
  constructor(private readonly transport: RoolTransport) {}

  get(): Promise<UserProfile> {
    return this.transport.requestJson("/v2/me/profile");
  }

  replace(profile: UserProfile): Promise<UserProfile> {
    return this.transport.requestJson(
      "/v2/me/profile",
      jsonRequest("PUT", profile),
    );
  }
}

class UserAppDataClient implements UserAppDataApi {
  constructor(private readonly transport: RoolTransport) {}

  get(): Promise<UserAppData> {
    return this.transport.requestJson("/v2/me/app-data");
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.transport.request(
      `/v2/me/app-data/${encodeURIComponent(key)}`,
      jsonRequest("PUT", { value }),
    );
  }

  async delete(key: string): Promise<void> {
    await this.transport.request(`/v2/me/app-data/${encodeURIComponent(key)}`, {
      method: "DELETE",
    });
  }
}
