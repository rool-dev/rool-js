import {
  machineSearch,
  type MachineSearchOptions,
  type MachineSearchPage,
} from "./search.js";
import {
  MachineConversations,
  type ConversationRequestOptions,
  type MachineAgent,
} from "./conversations.js";

import { runRoolLlm, VALID_AGENT_NAME } from "./rool-llm.js";
import { machineStorage } from "./storage.js";
import type { RoolClientEvent } from "./events.js";
import { WatchedValue } from "./watched-value.js";
import {
  createMachineFiles,
  type MachineFiles,
  type MachineFileRequestInit,
  type MachineFileUploadProgress,
} from "./files.js";
import {
  createMachineStructuredApis,
  type MachineCollectionsApi,
  type MachineObjectsApi,
  type MachineStructuredRequestOptions,
} from "./structured.js";
import type {
  CreateMachineInvite,
  CreatedMachineInvite,
  MachineCheckpoint,
  MachineCreation,
  MachineCheckpointRestore,
  MachineFetchInit,
  MachineInvite,
  MachineMember,
  MachineMemberRoleConfiguration,
  MachineMcpProvider,
  MachineMeta,
  MachineSettings,
  MachineTheme,
  MachineResources,
  MachineStorage,
  MachineSummary,
  McpAuthorization,
  McpConnection,
  ModelCatalog,
  PendingMachineMember,
} from "./types.js";
import { readExecStream, type MachineExecEvent } from "./exec.js";
import {
  MachineImageSelectionClient,
  type MachineImageSelectionApi,
} from "./machine-images.js";

export interface MachineSettingsApi {
  get(): Promise<MachineSettings>;
  /** Rename the machine, as an admin of its paying account. */
  replace(settings: MachineSettings): Promise<MachineSettings>;
  /** A JSON object of at most 16 KiB; null returns it to its machine image's, or the app's. */
  setTheme(theme: MachineTheme | null): Promise<MachineTheme | null>;
  /** The machine's icon, a data URI of a WebP, PNG or JPEG picture of at most
   *  64 KiB; null returns it to its machine image's, or none. */
  setIcon(icon: string | null): Promise<string | null>;
  /** The machine's custom instructions; "" without any. */
  getInstructions(): Promise<string>;
  /** At most 10,000 characters; "" clears them. */
  setInstructions(instructions: string): Promise<string>;
}

export interface MachineExecOptions extends MachineExecvOptions {
  /** Bash command, run in a fresh shell with the member's home as its initial directory. */
  command: string;
}

export interface MachineExecvOptions {
  /** UTF-8 text passed to standard input. */
  stdin?: string;
  /** Server execution timeout; defaults to 30,000 ms, clamped to 1,000–350,000 ms. */
  timeoutMs?: number;
  /** Superadmins only: execute as another member of this machine. */
  asUserId?: string;
  /** Abort the request. A command given no `stdin` is then ended in the machine; one with `stdin` runs to its timeout. */
  signal?: AbortSignal;
}

export interface MachineExecResult {
  /** Nonzero command exit codes are returned, not thrown. */
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export type MachineMetadata = MachineMeta;

/** The machine's metadata document. `set` and `delete` are read-merge-replace
 *  conveniences; the last writer wins. */
export interface MachineMetadataApi {
  get(options?: MachineStructuredRequestOptions): Promise<MachineMetadata>;
  replace(
    metadata: MachineMetadata,
    options?: MachineStructuredRequestOptions,
  ): Promise<MachineMetadata>;
  set(
    key: string,
    value: unknown,
    options?: MachineStructuredRequestOptions,
  ): Promise<MachineMetadata>;
  delete(
    key: string,
    options?: MachineStructuredRequestOptions,
  ): Promise<MachineMetadata>;
}

export interface MachineCheckpointsApi {
  /** Every restorable checkpoint, oldest first. */
  list(): Promise<MachineCheckpoint[]>;
  /** Restore the whole machine to a checkpoint. Nothing is discarded: the restored state is added as the newest checkpoint. */
  restore(checkpointId: string): Promise<MachineCheckpointRestore>;
}

export interface MachineMembersApi {
  list(): Promise<MachineMember[]>;
  /** Takers of the paying account's open invites that put them here; account admins only. */
  pending(): Promise<PendingMachineMember[]>;
  getRole(userId: string): Promise<MachineMemberRoleConfiguration>;
  /** Account admins only; can also add a member of the paying account directly. */
  replaceRole(
    userId: string,
    configuration: MachineMemberRoleConfiguration,
  ): Promise<MachineMemberRoleConfiguration>;
  /** Account admins can remove anyone; any machine member can leave. */
  remove(userId: string): Promise<void>;
}

/** Machine invitations are managed by admins of the paying account. */
export interface MachineInvitesApi {
  list(): Promise<MachineInvite[]>;
  create(invite: CreateMachineInvite): Promise<CreatedMachineInvite>;
  revoke(inviteId: string): Promise<void>;
}

export interface MachineMcpProvidersApi {
  /** Built-in and account-defined MCP providers available to this machine. */
  list(): Promise<MachineMcpProvider[]>;
  /** Starts OAuth consent. Connections are created only after authorization completes. */
  startAuthorization(providerId: string): Promise<McpAuthorization>;
  /** Connects a non-OAuth (none or headers) account provider directly to this machine. */
  connect(providerId: string): Promise<McpConnection>;
}

export interface MachineMcpConnectionsView {
  readonly connections: readonly McpConnection[];
  readonly loading: boolean;
  readonly error: unknown;
}

export type MachineMcpConnectionsListener = (
  view: MachineMcpConnectionsView,
) => void;

export interface MachineMcpConnectionsApi {
  list(): Promise<McpConnection[]>;
  watch(listener: MachineMcpConnectionsListener): () => void;
  get(connectionId: string): Promise<McpConnection>;
  remove(connectionId: string): Promise<void>;
  startAuthorization(connectionId: string): Promise<McpAuthorization>;
  clearAuthorization(connectionId: string): Promise<McpConnection>;
}

export interface RoolMachineTransport {
  send(
    path: string,
    init?: MachineFileRequestInit,
    onUploadProgress?: (progress: MachineFileUploadProgress) => void,
  ): Promise<Response>;
  request(
    path: string,
    init?: RequestInit,
    allowHttpErrors?: boolean,
  ): Promise<Response>;
  requestJson<T>(path: string, init?: RequestInit): Promise<T>;
  subscribeEvents(listener: (event: RoolClientEvent) => void): () => void;
  deleted(): void;
}

export class RoolMachine {
  readonly files: MachineFiles;
  private readonly agentHandles = new Map<string, MachineAgent>();
  readonly metadata: MachineMetadataApi;
  readonly collections: MachineCollectionsApi;
  readonly objects: MachineObjectsApi;
  readonly settings: MachineSettingsApi;
  readonly checkpoints: MachineCheckpointsApi;
  readonly members: MachineMembersApi;
  readonly invites: MachineInvitesApi;
  readonly mcpProviders: MachineMcpProvidersApi;
  readonly mcpConnections: MachineMcpConnectionsApi;
  readonly machineImage: MachineImageSelectionApi;

  private readonly path: string;
  private readonly disposeFiles: () => void;

  constructor(
    readonly id: string,
    private readonly transport: RoolMachineTransport,
  ) {
    if (!id) throw new Error("machineId is required");

    this.path = `/v2/machines/${encodeURIComponent(id)}`;
    const files = createMachineFiles(id, transport.send);
    this.files = files;
    this.disposeFiles = () => files.dispose();
    const structured = createMachineStructuredApis(this.files);
    this.metadata = new MachineMetadataClient(this.path, transport);
    this.collections = structured.collections;
    this.objects = structured.objects;
    this.settings = new MachineSettingsClient(this.path, transport);
    this.checkpoints = new MachineCheckpointsClient(this.path, transport);
    this.members = new MachineMembersClient(this.path, transport);
    this.invites = new MachineInvitesClient(this.path, transport);
    this.mcpProviders = new MachineMcpProvidersClient(this.path, transport);
    this.machineImage = new MachineImageSelectionClient(this.id, this.path, transport);
    this.mcpConnections = new MachineMcpConnectionsClient(
      this.id,
      this.path,
      transport,
    );
  }

  /** Agents available on this machine. */
  async listAgents(options: ConversationRequestOptions = {}): Promise<MachineAgent[]> {
    const agents: unknown = JSON.parse(await runRoolLlm(this.execv.bind(this), ["agents"], options));
    if (!Array.isArray(agents) || !agents.every(id => typeof id === "string")) {
      throw new Error("Agent list returned invalid JSON");
    }
    return agents.filter(id => VALID_AGENT_NAME.test(id)).map(id => this.agentHandle(id));
  }

  /** Select an agent by name. Rejects if it is unavailable. */
  async agent(id: string, options?: ConversationRequestOptions): Promise<MachineAgent> {
    const agent = (await this.listAgents(options)).find(agent => agent.id === id);
    if (!agent) throw new Error(`No agent named ${JSON.stringify(id)} on machine ${this.id}`);
    return agent;
  }

  private agentHandle(id: string): MachineAgent {
    let agent = this.agentHandles.get(id);
    if (!agent) {
      agent = new MachineConversations(this.id, this.path, id, this.transport, this.execv.bind(this));
      this.agentHandles.set(id, agent);
    }
    return agent;
  }

  /** Search readable machine content. */
  search(options: MachineSearchOptions): Promise<MachineSearchPage> {
    return machineSearch(this.execv.bind(this), options);
  }

  /** The models a prompt here may use; refetch on `providers_changed`. */
  getModels(options: { signal?: AbortSignal } = {}): Promise<ModelCatalog> {
    return this.transport.requestJson(`${this.path}/models`, {
      signal: options.signal,
    });
  }

  /** Disk usage against the machine's limit, split by what uses it. A first call on a large machine can take a while. */
  getStorage(options: { signal?: AbortSignal } = {}): Promise<MachineStorage> {
    return machineStorage(this.execv.bind(this), options);
  }

  /** CPU and memory as the machine sees them. Reading never starts a stopped machine. */
  getResources(
    options: { signal?: AbortSignal } = {},
  ): Promise<MachineResources> {
    return this.transport.requestJson(`${this.path}/resources`, {
      signal: options.signal,
    });
  }

  /** Shut the machine down after saving its state. The next request that needs it starts it again. */
  async stop(): Promise<void> {
    await this.transport.request(`${this.path}/stop`, { method: "POST" });
  }

  /** Run a command as the authenticated editor and collect its output as text. */
  exec(options: MachineExecOptions): Promise<MachineExecResult> {
    return collectExec(this.execStream(options));
  }

  /** Run a command and receive its output as it is produced, as bytes; the last event is its exit. */
  async *execStream(
    options: MachineExecOptions,
  ): AsyncGenerator<MachineExecEvent> {
    const { command, ...rest } = options;
    yield* this.execRequest("exec", { command }, rest);
  }

  /** Run a program without a shell and collect its output as text. More efficient than `exec`, which starts a shell first. `argv[0]` is the program's absolute path. The program starts in the member's home directory, as a command run with `exec` does. */
  execv(argv: readonly string[], options: MachineExecvOptions = {}): Promise<MachineExecResult> {
    return collectExec(this.execvStream(argv, options));
  }

  /** Run a program with these arguments, without a shell, and receive its output as it is produced. */
  async *execvStream(
    argv: readonly string[],
    options: MachineExecvOptions = {},
  ): AsyncGenerator<MachineExecEvent> {
    yield* this.execRequest("execv", { argv }, options);
  }

  private async *execRequest(
    route: "exec" | "execv",
    program: { command: string } | { argv: readonly string[] },
    { stdin, timeoutMs, asUserId, signal }: MachineExecvOptions,
  ): AsyncGenerator<MachineExecEvent> {
    const response = await this.transport.request(`${this.path}/${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/vnd.rool.exec-stream",
      },
      body: JSON.stringify({ ...program, stdin, timeoutMs, asUserId }),
      signal,
    });
    yield* readExecStream(response);
  }

  get(): Promise<MachineSummary> {
    return this.transport.requestJson(this.path);
  }

  /** Delete the machine, as an admin of its paying account. */
  async delete(): Promise<void> {
    await this.transport.request(this.path, { method: "DELETE" });
    this.disposeFiles();
    this.transport.deleted();
  }

  duplicate({ name, accountId, memoryMib, type }: MachineCreation): Promise<MachineSummary> {
    return this.transport.requestJson(`${this.path}/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, accountId, memoryMib, type }),
    });
  }

  /** Set the machine's size, one of `getPricing().memory.sizesMib`, as an
   *  admin of its account. Another size fails with `invalid_machine_memory`.
   *  It boots that way next time; a running machine is stopped. Returns a
   *  summary for machine members, or nothing for non-member admins. */
  async setMemory(memoryMib: number): Promise<MachineSummary | void> {
    const response = await this.transport.request(`${this.path}/memory`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memoryMib }),
    });
    if (response.status === 204) return;
    return response.json();
  }

  /** @deprecated Use `setMemory`. Sets the size by its old name. With null it
   *  sets a legacy default that follows the account's plan. */
  async setType(type: string | null): Promise<MachineSummary | void> {
    const response = await this.transport.request(`${this.path}/type`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type }),
    });
    if (response.status === 204) return;
    return response.json();
  }

  /** Set the most the machine's files may take, as an admin of its account:
   *  from 100 MiB to 40 GiB, a guard against one machine filling up. Null takes
   *  the quota off, which is how a machine starts; it can then hold 40 GiB.
   *  Setting 40 GiB is the same as null, and reads back as null. What the
   *  account's machines may hold together is `RoolAccount.storage.totalBytes`. Fails with
   *  `invalid_quota` outside that range. It applies when the machine next
   *  starts; a running machine is stopped. Returns a summary for machine
   *  members, or nothing for non-member admins. */
  async setQuota(bytes: number | null): Promise<MachineSummary | void> {
    const response = await this.transport.request(`${this.path}/quota`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bytes }),
    });
    if (response.status === 204) return;
    return response.json();
  }

  /** Move the machine to another account, as an admin of both. */
  async move(accountId: string): Promise<void> {
    await this.transport.request(`${this.path}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    });
  }

  /** Account admins only. Returns no summary when the caller is not a machine member. */
  async setHostname(hostname: string): Promise<MachineSummary | void> {
    const response = await this.transport.request(`${this.path}/hostname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostname }),
    });
    if (response.status === 204) return;
    return response.json();
  }

  fetchUrl(url: string, init: MachineFetchInit = {}): Promise<Response> {
    const { signal, ...upstreamInit } = init;
    return this.transport.request(
      `${this.path}/fetch`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, ...upstreamInit }),
        signal,
      },
      true,
    );
  }
}

class MachineSettingsClient implements MachineSettingsApi {
  constructor(
    private readonly machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {}

  get(): Promise<MachineSettings> {
    return this.transport.requestJson(`${this.machinePath}/settings`);
  }

  replace(settings: MachineSettings): Promise<MachineSettings> {
    return this.transport.requestJson(`${this.machinePath}/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
  }

  async setTheme(theme: MachineTheme | null): Promise<MachineTheme | null> {
    return (await this.put<{ theme: MachineTheme | null }>("theme", { theme })).theme;
  }

  async setIcon(icon: string | null): Promise<string | null> {
    return (await this.put<{ icon: string | null }>("icon", { icon })).icon;
  }

  async getInstructions(): Promise<string> {
    const { instructions } = await this.transport.requestJson<{ instructions: string }>(`${this.machinePath}/instructions`);
    return instructions;
  }

  async setInstructions(instructions: string): Promise<string> {
    return (await this.put<{ instructions: string }>("instructions", { instructions })).instructions;
  }

  private put<T>(what: string, body: unknown): Promise<T> {
    return this.transport.requestJson(`${this.machinePath}/${what}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
}

class MachineMetadataClient implements MachineMetadataApi {
  private readonly path: string;

  constructor(
    machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {
    this.path = `${machinePath}/meta`;
  }

  get(options: MachineStructuredRequestOptions = {}): Promise<MachineMetadata> {
    return this.transport.requestJson(this.path, { signal: options.signal });
  }

  replace(
    metadata: MachineMetadata,
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineMetadata> {
    return this.transport.requestJson(this.path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metadata),
      signal: options.signal,
    });
  }

  async set(
    key: string,
    value: unknown,
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineMetadata> {
    if (!key) throw new Error("Machine metadata key is required");
    const current = await this.get(options);
    if (
      Object.hasOwn(current, key) &&
      JSON.stringify(current[key]) === JSON.stringify(value)
    ) {
      return current;
    }
    return this.replace({ ...current, [key]: value }, options);
  }

  async delete(
    key: string,
    options: MachineStructuredRequestOptions = {},
  ): Promise<MachineMetadata> {
    if (!key) throw new Error("Machine metadata key is required");
    const current = await this.get(options);
    if (!Object.hasOwn(current, key)) return current;
    const { [key]: _removed, ...rest } = current;
    return this.replace(rest, options);
  }
}

class MachineCheckpointsClient implements MachineCheckpointsApi {
  constructor(
    private readonly machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {}

  async list(): Promise<MachineCheckpoint[]> {
    const { checkpoints } = await this.transport.requestJson<{
      checkpoints: MachineCheckpoint[];
    }>(`${this.machinePath}/checkpoints`);
    return checkpoints;
  }

  restore(checkpointId: string): Promise<MachineCheckpointRestore> {
    return this.transport.requestJson(
      `${this.machinePath}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      { method: "POST" },
    );
  }
}

class MachineMembersClient implements MachineMembersApi {
  constructor(
    private readonly machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {}

  list(): Promise<MachineMember[]> {
    return this.transport.requestJson(`${this.machinePath}/members`);
  }

  async pending(): Promise<PendingMachineMember[]> {
    const { pending } = await this.transport.requestJson<{
      pending: PendingMachineMember[];
    }>(`${this.machinePath}/pending-members`);
    return pending;
  }

  getRole(userId: string): Promise<MachineMemberRoleConfiguration> {
    return this.transport.requestJson(this.rolePath(userId));
  }

  replaceRole(
    userId: string,
    configuration: MachineMemberRoleConfiguration,
  ): Promise<MachineMemberRoleConfiguration> {
    return this.transport.requestJson(this.rolePath(userId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(configuration),
    });
  }

  async remove(userId: string): Promise<void> {
    await this.transport.request(this.memberPath(userId), { method: "DELETE" });
  }

  private memberPath(userId: string): string {
    return `${this.machinePath}/members/${encodeURIComponent(userId)}`;
  }

  private rolePath(userId: string): string {
    return `${this.memberPath(userId)}/role`;
  }
}

class MachineMcpProvidersClient implements MachineMcpProvidersApi {
  constructor(
    private readonly machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {}

  async list(): Promise<MachineMcpProvider[]> {
    const { providers } = await this.transport.requestJson<{ providers: MachineMcpProvider[] }>(
      `${this.machinePath}/mcp-providers`,
    );
    return providers;
  }

  startAuthorization(providerId: string): Promise<McpAuthorization> {
    return this.transport.requestJson(
      `${this.machinePath}/mcp-providers/${encodeURIComponent(providerId)}/authorization`,
      { method: "POST" },
    );
  }

  connect(providerId: string): Promise<McpConnection> {
    return this.transport.requestJson(
      `${this.machinePath}/mcp-providers/${encodeURIComponent(providerId)}/connect`,
      { method: "POST" },
    );
  }
}

class MachineMcpConnectionsClient implements MachineMcpConnectionsApi {
  private readonly path: string;
  private readonly watched: WatchedValue<McpConnection[]>;

  constructor(
    machineId: string,
    machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {
    this.path = `${machinePath}/mcp-connections`;
    this.watched = new WatchedValue(
      (signal) => this.load(signal),
      (listener) => transport.subscribeEvents(listener),
      (event) => event.type === "mcp_connections_changed" && event.machineId === machineId,
      () => [],
    );
  }

  list(): Promise<McpConnection[]> {
    return this.load();
  }

  watch(listener: MachineMcpConnectionsListener): () => void {
    return this.watched.watch(({ value, loading, error }) => listener({ connections: [...value], loading, error }));
  }

  get(connectionId: string): Promise<McpConnection> {
    return this.transport.requestJson(this.connectionPath(connectionId));
  }

  async remove(connectionId: string): Promise<void> {
    await this.transport.request(this.connectionPath(connectionId), {
      method: "DELETE",
    });
  }

  startAuthorization(connectionId: string): Promise<McpAuthorization> {
    return this.transport.requestJson(
      `${this.connectionPath(connectionId)}/authorization`,
      { method: "POST" },
    );
  }

  clearAuthorization(connectionId: string): Promise<McpConnection> {
    return this.transport.requestJson(
      `${this.connectionPath(connectionId)}/authorization`,
      { method: "DELETE" },
    );
  }

  private async load(signal?: AbortSignal): Promise<McpConnection[]> {
    const result = await this.transport.requestJson<{
      connections: McpConnection[];
    }>(this.path, { signal });
    return result.connections;
  }

  private connectionPath(connectionId: string): string {
    return `${this.path}/${encodeURIComponent(connectionId)}`;
  }
}

class MachineInvitesClient implements MachineInvitesApi {
  constructor(
    private readonly machinePath: string,
    private readonly transport: RoolMachineTransport,
  ) {}

  list(): Promise<MachineInvite[]> {
    return this.transport.requestJson(`${this.machinePath}/invites`);
  }

  create(invite: CreateMachineInvite): Promise<CreatedMachineInvite> {
    return this.transport.requestJson(`${this.machinePath}/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(invite),
    });
  }

  async revoke(inviteId: string): Promise<void> {
    await this.transport.request(
      `${this.machinePath}/invites/${encodeURIComponent(inviteId)}`,
      { method: "DELETE" },
    );
  }
}

// Output decoded as text, collected until the exit.
async function collectExec(events: AsyncIterable<MachineExecEvent>): Promise<MachineExecResult> {
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  const output = { stdout: "", stderr: "" };
  for await (const event of events) {
    if (event.type === "exit") {
      return {
        exitCode: event.exitCode,
        stdout: output.stdout + decoders.stdout.decode(),
        stderr: output.stderr + decoders.stderr.decode(),
        durationMs: event.durationMs,
      };
    }
    output[event.type] += decoders[event.type].decode(event.data, {
      stream: true,
    });
  }
  throw new Error("The command's output ended before its exit");
}
