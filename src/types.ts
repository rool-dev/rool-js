/** The known plans, and any the server adds later. An account with no plan has `team` today; treat `none` the same, the name it will get. */
export type RoolPlan =
  | "none"
  | "standard"
  | "plus"
  | "pro"
  | "essential"
  | "scale"
  | "team"
  | (string & {});
export type ClientCompatibility = "ok" | "unsupported";

/** Current or last subscription. The account's plan, not this status, decides access. */
export interface AccountSubscription {
  provider: "stripe" | "apple";
  status: "active" | "cancelling" | "past_due" | "ended" | "unknown";
}

/** The signed-in person. Plans and balances belong to accounts. */
export interface RoolUser {
  id: string;
  email: string;
  photoUrl: string | null;
  totalCreditsUsed: number;
  createdAt: string;
  lastActivity: string | null;
}

/** An account the user is a member of: what pays, and on which plan. */
export interface RoolAccount {
  id: string;
  /** Null until the account first invites someone, when it is named after the
   *  inviter unless it has a name already. So an account with no name has one
   *  member: the user. */
  name: string | null;
  /** Whether this is the user's home, which they choose with `makeHome`. */
  home: boolean;
  role: "admin" | "member";
  /** The most the user may spend on the account in any 24 hours; null for no cap. */
  dailyLimitUsd: number | null;
  /** The user's charges on the account in the last 24 hours; 0 on an account with one member. */
  spentUsd: number;
  plan: RoolPlan;
  /** The dollar balance, which pays rent and refills the credits when they run low. */
  balanceUsd: number;
  /** The credit balance, which pays for AI, in credits: 1,000 are a dollar. */
  balanceCredits: number;
  /** The most the dollars may refill the credits by in any 24 hours; null
   *  for no limit, 0 for no refilling. */
  fillDailyLimitUsd: number | null;
  subscription: AccountSubscription | null;
  /** Automatic top-up: when the dollar balance is below the threshold, the
   *  saved card buys the amount, in dollars. Null when off. */
  autoRecharge: AutoRecharge | null;
  /** Whether a top-up has saved a card, which auto-recharge needs. */
  savedCard: boolean;
  /** When rent debt shut the account's machines; null while they may run. A
   *  top-up that pays the debt opens it again. */
  shutAt: string | null;
  /** End of a granted (not bought) plan, past or present; null if never granted. */
  compedUntil: string | null;
  /** Rool's Data Processing Agreement: since when it covers the account,
   *  whether by a business plan or by a grant, and when the cover stops if it
   *  is ending, as it does some time after the account leaves a business
   *  plan. Null when it does not cover the account. */
  dpa: { since: string; basis: "plan" | "grant"; until: string | null } | null;
  /** The last hourly refill, or the account's creation on plans without one. */
  refilledAt: string;
}

export interface AutoRecharge {
  thresholdUsd: number;
  amountUsd: number;
}

/** @deprecated The user mixed with their home account. Use `RoolUser` and `RoolAccount`. */
export interface UserAccount {
  id: string;
  email: string;
  photoUrl: string | null;
  /** @deprecated Use `RoolAccount.plan`. */
  plan: RoolPlan;
  /** @deprecated Use `RoolAccount.balanceCredits`. */
  creditsBalance: number;
  totalCreditsUsed: number;
  createdAt: string;
  lastActivity: string | null;
  /** @deprecated Use `RoolAccount.refilledAt`. */
  processedAt: string;
  /** @deprecated Use `RoolAccount.subscription`. */
  stripeStatus: string | null;
  /** @deprecated Use `RoolAccount.subscription`. */
  subscription: AccountSubscription | null;
}

export interface EmailAccessAddress {
  id: string;
  email: string;
  createdAt: string;
  confirmedAt: string | null;
  expiresAt: string | null;
}

export interface UserProfile {
  name: string | null;
  marketingOptIn: boolean;
}

export type UserAppData = Record<string, unknown>;

export interface ProviderDisclosure {
  id: string;
  name: string;
  vendor: string;
  whatIsSent: string;
  usedFor: string[];
}

export interface OptionalProvider extends ProviderDisclosure {
  whenOff: string;
  enabled: boolean;
}

/** All copy is server-written disclosure text; render it as-is. */
export interface Providers {
  always: ProviderDisclosure[];
  optional: OptionalProvider[];
}

/** New tiers may appear without an SDK release; treat an unknown one as "medium". */
export type ModelEffortCost = "low" | "medium" | "high" | (string & {});

export interface ModelEffort {
  id: string;
  name: string;
  description: string;
  /** A short icon name; fall back to a generic icon for one you don't know. */
  icon: string;
  cost: ModelEffortCost;
}

export interface Model {
  id: string;
  name: string;
  description: string;
  defaultEffort: string;
  /** Lightest first. */
  efforts: ModelEffort[];
}

export interface Price {
  amount: number;
  /** ISO 4217. */
  currency: string;
}

/** @deprecated Use `PricingMarket`, from `getPricing()`. */
export type Market =
  | { kind: "stripe"; currency: string; forSale: boolean; teams: boolean }
  | { kind: "apple"; forSale: boolean; teams: boolean };

/** How something is bought in the caller's market: a price on the web, or a
 *  product in the App Store, whose price comes from StoreKit. */
export interface Offer {
  price: Price | null;
  /** Tax is added to the price at checkout, where any applies; otherwise the
   *  price includes it. */
  taxOnTop: boolean;
  appleProductId: string | null;
}

/** @deprecated Use `PricedPlan`, from `getPricing()`. */
export interface PlanDefinition {
  id: string;
  /** Server-written; render it as-is. */
  name: string;
  /** The monthly subscription in the caller's market; null for a plan not
   *  sold there, such as a free one. */
  subscription: Omit<Offer, "taxOnTop"> | null;
  /** Plan ids to offer this plan's subscribers, cheapest first. Stepping down
   *  goes through the store's subscription management. */
  upgrades: string[];
  startCredits: number;
  hourlyCredits: number;
  /** The refill stops here; top-ups may go above it. */
  maxCredits: number;
  /** Machines the account may pay for; null for no limit. */
  maxMachines: number | null;
  machine: {
    type: string;
    memoryMib: number;
    vcpus: number;
    storageBytes: number;
  };
  customHostname: boolean;
  mcp: boolean;
  /** Whether machines the account pays for can edit machine images. Running
   *  one, and copying one from the Rool Hub, need no plan. */
  machineImages: boolean;
}

/** @deprecated The credit pack is no longer sold; dollars are, see `Pricing.dollars`. */
export interface TopUpDefinition extends Omit<Offer, "taxOnTop"> {
  id: string;
  credits: number;
}

/** @deprecated Use `RentedMachineType`, from `getPricing()`. */
export interface MachineTypeDefinition {
  type: string;
  memoryMib: number;
  vcpus: number;
  storageBytes: number;
  monthlyRent: Price;
  /** False for a type that cannot be chosen yet. */
  available: boolean;
}

/** @deprecated Use `Pricing`, from `getPricing()`. This is the frozen copy
 *  `getPlans()` returns. */
export interface PlanCatalog {
  market: Market;
  plans: PlanDefinition[];
  topUps: TopUpDefinition[];
  machineTypes: MachineTypeDefinition[];
  usage: UsagePricing;
}

/** What Rool sells, for the caller's market: plans, rented machine types,
 *  dollars and the price of each call. */
export interface Pricing {
  market: PricingMarket;
  /** The consumer plans, cheapest first. */
  plans: PricedPlan[];
  /** The business plans, cheapest first, which come with Rool's Data
   *  Processing Agreement. An account on any consumer plan may buy one that
   *  has a `subscription`. An account's `plan` may be in either list. */
  businessPlans: PricedPlan[];
  /** An account without a plan: no refill and no new free machines. */
  noPlan: {
    /** How far its dollars refill its credits. */
    creditCap: number;
    models: Array<{ id: string; name: string }>;
  };
  /** The types a rented machine may have. A rented machine has every feature. */
  machineTypes: RentedMachineType[];
  dollars: {
    /** A credit's worth: 1,000 credits are a dollar. */
    usdPerCredit: number;
    /** A top-up is whole dollars in this range, tax on top. */
    topUp: { minUsd: number; maxUsd: number };
    /** Below this many credits, dollars refill them to the cap, by at most
     *  this much at a time. */
    fill: { belowCredits: number; maxUsd: number };
    /** How many days of its rent an account's dollars may fall below zero. */
    overdraftDays: number;
  };
  /** What calls cost, in dollars: every model first, then the other items. */
  usage: UsagePrice[];
}

/** How the caller buys, decided by the server from their platform, country
 *  and any Stripe subscription they have. Prices show either way; the flags
 *  say what the caller may buy here. Treat a kind you don't know as selling
 *  nothing. */
export interface PricingMarket {
  kind: "stripe" | "apple";
  /** ISO 4217, what subscriptions are priced in on the web; null in the App
   *  Store, where prices come from StoreKit. */
  currency: string | null;
  subscriptions: boolean;
  /** Dollar top-ups, which are sold on the web only (`top_up_not_available`). */
  dollars: boolean;
  /** Whether the caller may start a team (`team_not_available`). */
  teams: boolean;
}

/** A plan as the server sells and enforces it. `id` matches `RoolAccount.plan`;
 *  plans are added without an SDK release, so it is an open string. */
export interface PricedPlan {
  id: string;
  /** Server-written; render it as-is. */
  name: string;
  /** The monthly subscription in the caller's market; null for a plan that
   *  is not bought, such as a free one. */
  subscription: Offer | null;
  /** Plan ids to offer this plan's subscribers, cheapest first. Stepping down
   *  goes through the store's subscription management. */
  upgrades: string[];
  /** `start` is given at signup and is what a new subscription raises the
   *  credits to; the hourly refill stops at `cap`. A plan with `monthly`
   *  credits has no hourly refill: each paid month raises the credits to
   *  `monthly`, and credits left from the month before are not added on top. */
  credits: { start: number; hourly: number; monthly: number; cap: number };
  /** The machines the plan gives, and what each of them has. Machines beyond
   *  `count` are rented. */
  freeMachines: {
    count: number;
    type: string;
    memoryMib: number;
    vcpus: number;
    storageBytes: number;
    customHostname: boolean;
    mcp: boolean;
    /** Editing machine images. Running one, and copying one from the Rool
     *  Hub, need no plan. */
    machineImages: boolean;
  };
  /** The models the plan includes; a user's own provider settings may take
   *  some of them away. */
  models: Array<{ id: string; name: string }>;
}

export interface RentedMachineType {
  type: string;
  memoryMib: number;
  vcpus: number;
  storageBytes: number;
  /** In dollars, paid by the second from the account's dollar balance. */
  monthlyRent: Price;
}

/** @deprecated Use `Pricing.usage` and `Pricing.dollars.usdPerCredit`. */
export interface UsagePricing {
  currency: "USD";
  /** A credit's worth, for showing a price in Rool.app's unit. */
  usdPerCredit: number;
  /** Every model first, then the other items, in display order. */
  prices: UsagePrice[];
}

export type UsagePrice = { id: string; name: string } & (
  | {
      kind: "tokens";
      inputPer1M: number;
      cachedPer1M: number;
      outputPer1M: number;
    }
  | { kind: "unit"; unit: string; perUnit: number }
);

/** All copy is server-written; render it as-is. */
export interface ModelCatalog {
  default: string;
  models: Model[];
}

export type MachineRole = "owner" | "admin" | "editor" | "viewer";
export type MachineLifecycleState = "active" | "locked";
export type MachineMeta = Record<string, unknown>;

export interface MachineSummary {
  id: string;
  name: string;
  hostname: string;
  webDavUrl: string;
  inboundEmailAddress: string;
  meta: MachineMeta;
  /** The machine's own theme; null without one. */
  theme: MachineTheme | null;
  /** The machine's own icon, a data URI of a WebP, PNG or JPEG picture; null without one. */
  icon: string | null;
  role: MachineRole;
  ownerId: string;
  /** The account that pays for the machine. */
  accountId: string;
  /** The account that pays for the user's work on it: the machine's account
   *  when they are on its roster, their home account otherwise. */
  payingAccountId: string;
  /** The hardware it boots with: its own type when rented, its plan's when free. */
  machineType: string;
  /** Whether it pays rent; a free machine is one of its account's plan. */
  rented: boolean;
  size: number;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
  state: MachineLifecycleState;
  /** The machine image it runs; null on the stock system. */
  machineImage: MachineImageRef | null;
}

export interface WebdavCredential {
  id: string;
  userId: string;
  name: string;
  url: string;
  username: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface CreateWebdavCredential {
  name: string;
}

export interface CreatedWebdavCredential extends WebdavCredential {
  password: string;
}

export interface MachineSettings {
  name: string;
}

export interface MachineCreation extends MachineSettings {
  /** A type from `Pricing.machineTypes` rents the machine; without one it
   *  takes one of the plan's free machines. Required on an account with no
   *  plan, where a copy defaults to the original's. */
  type?: string | null;
  /** An account the user is on the roster of; by default their home account
   *  (a duplicate goes where its original's work is paid from). */
  accountId?: string | null;
  /** A machine image of the paying account to boot on; the stock system by default. */
  machineImageId?: string | null;
}

export interface MachineCheckpoint {
  id: string;
  createdAt: string;
  /** Set on the checkpoint a restore created: when the restored checkpoint was taken. Kept after that checkpoint is thinned out. */
  restoredFrom: string | null;
  /** The state a restore replaced. Restore it to undo that restore. */
  preRestore: boolean;
}

export interface MachineCheckpointRestore {
  /** The newest checkpoint: the one the restore created, or the target itself when nothing changed. */
  checkpoint: MachineCheckpoint;
  /** The checkpoint holding the replaced state, or null when the machine was already at the target. */
  replacedCheckpointId: string | null;
}

/**
 * The machine's own view of its CPU and memory. CPU time is cumulative: load over an
 * interval is Δ`cpuBusySeconds` / (Δ`uptimeSeconds` × `vcpus`) between two readings.
 * `uptimeSeconds` is a counter for that formula, not how long the machine has been up.
 */
export type MachineResources =
  | { running: false }
  | {
      running: true;
      vcpus: number;
      cpuBusySeconds: number;
      uptimeSeconds: number;
      memTotalBytes: number;
      memAvailableBytes: number;
    };

/** Allocated bytes per part of the machine disk; they add up to `usedBytes`. */
export interface MachineStorageAreas {
  files: number;
  conversations: number;
  objects: number;
  /** Members' home folders, when they are kept on the machine disk. */
  home: number;
  /** Filesystem metadata and the machine's own state. */
  other: number;
}

export interface MachineStorage {
  usedBytes: number;
  planBytes: number;
  /** Room left under the plan; 0 while over it, never negative. */
  availableBytes: number;
  /** Set while usage is over the plan; writes stop at this time until usage is back under it. */
  graceEndsAt: string | null;
  areas: MachineStorageAreas;
}

export interface MachineMember {
  userId: string;
  email: string;
  name: string | null;
  role: MachineRole;
  photoUrl: string | null;
}

export interface MachineMemberRoleConfiguration {
  role: MachineRole;
}

export type MachineInviteRole = Exclude<MachineRole, "owner">;
export type MachineInviteEmailStatus =
  "sent" | "not_configured" | "failed" | "cooldown" | "rate_limited";

export interface MachineInvite {
  id: string;
  role: MachineInviteRole;
  email: string | null;
  createdById: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number | null;
  useCount: number;
}

export interface CreateMachineInvite {
  role: MachineInviteRole;
  email?: string | null;
  expiresInDays?: number | null;
  maxUses?: number | null;
}

export interface CreatedMachineInvite extends MachineInvite {
  url: string;
  emailStatus: MachineInviteEmailStatus | null;
}

export interface MachineInvitePreview {
  machineId: string;
  machineName: string;
  role: MachineInviteRole;
  email: string | null;
  inviterName: string | null;
}

export interface McpProvider {
  id: string;
  name: string;
  description: string;
  logoUrl: string;
}

export type McpConnectionAuthentication =
  | { type: "none" }
  | { type: "headers"; headers: Record<string, string> }
  | { type: "oauth"; clientId?: never; clientSecret?: never }
  | { type: "oauth"; clientId: string; clientSecret: string };

export type McpConnectionAuthenticationSummary =
  | { type: "none" }
  | { type: "headers"; headerNames: string[] }
  | {
      type: "oauth";
      authorized: boolean;
      /** Matches the startAuthorization result; shared by connections from one consent. */
      authorizationId?: string;
      clientId?: boolean;
      clientSecret?: boolean;
    };

export interface McpConnection {
  id: string;
  name: string;
  description?: string;
  hostname: string;
  /** @deprecated Use hostname. This contains only the hostname, not the full endpoint URL. */
  url: string;
  logoUrl?: string;
  authentication: McpConnectionAuthenticationSummary;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCustomMcpConnection {
  name: string;
  /** Optional description, at most 160 characters after whitespace normalization. */
  description?: string;
  /** Full HTTPS endpoint URL. Responses expose only its hostname. */
  url: string;
  authentication: McpConnectionAuthentication;
}

export type CreateMcpConnection = CreateCustomMcpConnection;

export interface McpAuthorization {
  /** Opaque identifier unique to this OAuth start, not the OAuth state. */
  authorizationId: string;
  authorizationUrl: string;
  expiresAt: string;
}

export type InviteRedemptionStatus = "joined" | "upgraded" | "already_member";

export type AccountRole = "admin" | "member";

export interface AccountMember {
  userId: string;
  email: string;
  name: string | null;
  photoUrl: string | null;
  role: AccountRole;
  joinedAt: string;
  /** The most they may spend on the account in any 24 hours; null for no cap. */
  dailyLimitUsd: number | null;
  /** Their charges on the account in the last 24 hours. */
  spentUsd: number;
}

/** A machine an account pays for, as its admins see it. */
export interface AccountMachine {
  id: string;
  name: string;
  hostname: string;
  ownerId: string;
  /** The admin's own role on it; null when they are not a member. */
  role: MachineRole | null;
  memberCount: number;
  /** The hardware it boots with; a rented one's rent is in `getPricing().machineTypes`. */
  machineType: string;
  /** Whether it pays rent; a free machine is one of its account's plan. */
  rented: boolean;
  createdAt: string;
  updatedAt: string;
  state: MachineLifecycleState;
  /** The machine's own theme and icon; null without one. */
  theme: MachineTheme | null;
  icon: string | null;
  /** The machine image it runs; null on the stock system. */
  machineImage: MachineImageRef | null;
}

/** A machine a team invite puts its taker on when they accept. */
export interface AccountInviteMachine {
  machineId: string;
  role: MachineInviteRole;
}

export interface AccountInvite {
  id: string;
  role: AccountRole;
  email: string | null;
  machines: AccountInviteMachine[];
  createdById: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number | null;
  useCount: number;
}

export interface CreateAccountInvite {
  role: AccountRole;
  email?: string | null;
  expiresInDays?: number | null;
  maxUses?: number | null;
  /** Machines of the team its taker lands on; `machine_not_on_account` for any other, `account_invite_not_found` on a closed invite. */
  machines?: AccountInviteMachine[];
}

/** Someone a team invite will put on the machine when they accept it. */
export interface PendingMachineMember {
  inviteId: string;
  email: string | null;
  role: MachineInviteRole;
  expiresAt: string;
}

export interface CreatedAccountInvite extends AccountInvite {
  url: string;
  emailStatus: MachineInviteEmailStatus | null;
}

export interface AccountInvitePreview {
  accountId: string;
  accountName: string;
  role: AccountRole;
  email: string | null;
  inviterName: string | null;
}

export interface AccountInviteRedemption {
  accountId: string;
  role: AccountRole;
  status: InviteRedemptionStatus;
}

export interface InviteRedemption {
  machineId: string;
  role: MachineRole;
  status: InviteRedemptionStatus;
}

/** What a voucher grants. Kinds are added over time, so clients should prefer
 * the server-rendered description unless they need a kind's structured value. */
export type VoucherPayload = { kind: "credits"; credits: number };

export interface Voucher {
  id: string;
  /** Display form of the code, e.g. "K7M2-9QRT" */
  code: string;
  /** Claim URL carrying the code */
  url: string;
  voucher: VoucherPayload;
  /** The promise as a noun phrase, e.g. "10,000 AI credits" */
  description: string;
  /** Null while unclaimed */
  claimedAt: string | null;
  /** Claimer's display name, when claimed and they have one */
  claimedByName: string | null;
  createdAt: string;
  /** When the voucher expires, if it expires */
  expiresAt: string | null;
  /** The holder's own reminder of what they did with the code */
  note: string | null;
  /** Set when the holder has hidden this voucher; the code still claims */
  archivedAt: string | null;
}

export interface VoucherList {
  vouchers: Voucher[];
}

/** Changes to a voucher's bookkeeping. Undefined leaves a field as it is;
 * note: null clears it. */
export interface VoucherUpdate {
  note?: string | null;
  archived?: boolean;
}

export interface VoucherPreview {
  /** Display name of the person whose voucher this is */
  holderName: string | null;
  voucher: VoucherPayload;
  description: string;
}

export interface VoucherClaimResult {
  /** What the claiming account was granted */
  voucher: VoucherPayload;
  description: string;
}

export interface MachineFetchInit {
  method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface ServerInfo {
  version: string;
  minimumSdkVersion: string;
  compatibility: ClientCompatibility;
}

export interface RoolSession {
  user: RoolUser;
  /** The accounts the user is a member of, home account first. */
  accounts: RoolAccount[];
  profile: UserProfile;
  userAppData: UserAppData;
  machines: MachineSummary[];
  syncToken: string;
  server: ServerInfo;
}

export interface Greeting {
  title: string;
  text: string;
}

export interface SpeechmaticsToken {
  /** Short-lived key for the Speechmatics real-time API */
  token: string;
  /** Epoch milliseconds at which the token stops being accepted */
  expiresAt: number;
  /** Token lifetime in seconds */
  ttl: number;
}

export interface SpeechmaticsTokenOptions {
  /** Token lifetime in seconds, between 60 and 3600 (default 300) */
  ttl?: number;
}

export interface RoolRequestTokens {
  accessToken: string;
  roolToken: string;
}

export interface RoolTokenSource {
  readonly getTokens: () => Promise<RoolRequestTokens | undefined>;
}

export interface RoolAuth extends RoolTokenSource {
  initialize(): Promise<boolean>;
  isAuthenticated(): Promise<boolean>;
  login(appName: string, params?: Record<string, string>): Promise<void>;
  signup(appName: string, params?: Record<string, string>): Promise<void>;
  readonly logout: () => Promise<void>;
  onAuthStateChanged(listener: (authenticated: boolean) => void): () => void;
}

export interface RoolClientIdentity {
  appName?: string;
  appVersion?: string;
  osVersion?: string;
}

export interface RoolClientConfig {
  apiUrl?: string;
  /** Supply access and Rool tokens from an auth client. */
  getTokens?: () =>
    | RoolRequestTokens
    | null
    | undefined
    | Promise<RoolRequestTokens | null | undefined>;
  /**
   * Supply only an access token from an external auth client. Prefer getTokens
   * when the auth flow also issues a Rool token.
   */
  getAccessToken?: () =>
    string | null | undefined | Promise<string | null | undefined>;
  /** Called after an API response rejects the current authentication. */
  onAuthInvalidated?: () => void | Promise<void>;
  fetch?: typeof globalThis.fetch;
  client?: RoolClientIdentity;
}

export interface RoolProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
}

/** A step of a machine image's recipe: a shell command run as root. */
export interface MachineImageStep {
  run: string;
}

/** A file a machine image puts over its steps; a symlink has `link`. */
export interface MachineImageFile {
  path: string;
  size: number;
  mode: number;
  link?: string;
}

export interface MachineImageSettings {
  name: string;
  /** What the machine image is for. */
  description: string;
}

export type MachineImageReviewState = "pending" | "approved" | "rejected";

export interface MachineImageRevisionSummary {
  revision: number;
  stepCount: number;
  fileCount: number;
  /** The revision it was edited from. */
  parentRevision: number | null;
  createdAt: string;
  createdBy: string | null;
  /** Machines running it. */
  machines: number;
  /** On a copy from the Rool Hub: the revision of `copiedFromId` it holds. */
  copiedFromRevision: number | null;
  /** Its latest submission to the Hub; `note` says why one was rejected. */
  review: { state: MachineImageReviewState; note: string | null } | null;
}

/** A machine image of an account: files over the stock system and a recipe
 *  of steps run on that, kept as numbered revisions. */
export interface MachineImage extends MachineImageSettings {
  id: string;
  /** The revision machines follow. */
  defaultRevision: number;
  /** The Hub machine image this is a copy of, while that exists. */
  copiedFromId: string | null;
  /** The revision that one lists now; newer than every `copiedFromRevision`
   *  here when `updateCopy()` has something to add. */
  copiedFromPublishedRevision: number | null;
  /** The revision the Hub lists; null when not listed. */
  publishedRevision: number | null;
  /** Its name in the Hub, after its publisher's handle; null before its first
   *  submission, fixed from then on. */
  slug: string | null;
  /** Newest first. */
  revisions: MachineImageRevisionSummary[];
}

export interface MachineImageRevision extends MachineImageSettings {
  machineImageId: string;
  revision: number;
  defaultRevision: number;
  parentRevision: number | null;
  createdAt: string;
  createdBy: string | null;
  recipe: MachineImageStep[];
  files: MachineImageFile[];
  /** What its machines show where they have none of their own. */
  theme: MachineTheme | null;
  icon: string | null;
}

/** What a submission settles. */
export interface MachineImageSubmit {
  /** The default revision when left out. */
  revision?: number;
  /** What the account publishes as, unique across Rool. Required until the
   *  account has one; fixed once a submission is approved. */
  handle?: string;
  /** Shown with the machine image. Required until the account has one, and
   *  may change with any submission. */
  publisherName?: string;
  /** Made from the machine image's name when left out. */
  slug?: string;
}

/** What an account publishes to the Hub as. */
export interface HubPublisherSettings {
  handle: string;
  name: string;
  /** Until a submission is approved the handle is only held, and given back
   *  when nothing waits for review. */
  approved: boolean;
}

export interface HubPublisher {
  handle: string;
  name: string;
  /** When the account was made. */
  since: string;
}

export interface MachineImageSubmission {
  id: string;
  revision: number;
}

export interface CopiedMachineImage {
  id: string;
  name: string;
}

export interface MachineImageCopyUpdate {
  /** The copy's new revision. */
  revision: number;
  /** The Hub revision it holds. */
  copiedFromRevision: number;
}

/** A machine image the Rool Hub lists, as reviewed. */
export interface HubMachineImage extends MachineImageSettings {
  id: string;
  revision: number;
  stepCount: number;
  fileCount: number;
  /** Its address in the Hub is `publisher.handle`/`slug`. */
  slug: string;
  publisher: HubPublisher;
  /** Published by Rool. */
  official: boolean;
  hasIcon: boolean;
  publishedAt: string;
  /** Other accounts with a copy. */
  copies: number;
  /** Machines running those copies. */
  machines: number;
}

export interface HubMachineImageDetail extends HubMachineImage {
  recipe: MachineImageStep[];
  files: MachineImageFile[];
  /** What its machines show where they have none of their own. */
  theme: MachineTheme | null;
  icon: string | null;
}

/** A theme. Its shape is the client's own: the server stores any JSON object
 *  of at most 16 KiB and reads nothing in it. */
export type MachineTheme = Record<string, unknown>;

/** The machine image a machine runs, and the revision: its own after a save,
 *  the machine image's default otherwise. */
export interface MachineImageRef {
  id: string;
  name: string;
  revision: number;
  /** What that revision carries, which the machine shows where it has none
   *  of its own: `summary.theme ?? summary.machineImage?.theme`. */
  theme: MachineTheme | null;
  icon: string | null;
}

/** What `setDefaultRevision()` changed. */
export interface MachineImageDefaultChange {
  /** The default revision before. */
  previous: number;
  /** Machines restarted onto the new one. */
  restarted: number;
}

/** What a machine runs, and whether that is changing. */
export interface MachineImageState {
  /** null on the stock system. */
  machineImage: { id: string; name: string; revision: number; defaultRevision: number } | null;
  /** A move to another machine image or revision is building; the machine restarts when it is done. */
  changing: boolean;
  /** Why the last change failed. */
  error: string | null;
  /** Why the revision failed to build at boot, leaving the machine on the stock system. */
  bootFailure: string | null;
}
