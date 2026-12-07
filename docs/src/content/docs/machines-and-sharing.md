---
title: Machines and sharing
---

A machine handle groups everything that belongs to one VM: settings, files, conversations, structured data, checkpoints, and sharing.

```typescript
const [account] = await client.listAccounts();
const created = await client.account(account.id).machines.create({ name: "Research" });
const machine = client.machine(created.id);
```

`account(accountId).machines.create()` creates a machine billed to that account; a member who is not an admin gets `account_admin_required`. `client.machine()` only creates or reuses a local handle; it does not check the server. Call `machine.get()` when you need the latest summary. Use `listMachines()` to refresh the machines visible to the user.

## Lifecycle

Machine settings currently contain the name and are replaced as a whole. Renaming a machine and changing its hostname require an admin of its paying account. A machine also has a globally unique hostname used for a variety of public facing features. Set it with `machine.setHostname("research-notes")`. Hostnames contain 1 to 30 lowercase letters, numbers, or hyphens, cannot start or end with a hyphen, and cannot use a reserved name. `setHostname()` returns the updated summary, or `undefined` when the account admin is not a machine member. Use `client.account(accountId).machines.list()` to see the change in that case.

`duplicate()` lets an editor copy the machine's current files and conversations into an independent machine with the person making the copy as its only member, with the `editor` role. Sharing does not carry over. The copy goes to the account that pays for the person's work on the original, unless `accountId` says otherwise, and the person must be an admin of that account (`account_admin_required`): a non-admin member copying an account's machine names their home account. On an account with no plan the copy takes the original's `type` unless one is given.

`machine.move(accountId)` moves a machine to another account. It takes an admin of both accounts. When the two accounts are on different plans, the move stops the machine, so requests running in it fail with `machine_stopped`. A machine moving into an account that has a plan takes one of the plan's free machines, whether or not it was rented before, and gets the plan's hardware when it next starts; the move fails with `machine_limit_exceeded` when no free machine is left. A machine moving into an account with no plan is rented there at the type it has, so that account's dollar balance must cover its rent (`insufficient_balance`).

Rool creates filesystem checkpoints automatically, about every 30 seconds while the machine is writing. Older ones are thinned out to one per hour, then one per day, then one per month. `machine.checkpoints.list()` returns every restorable checkpoint, oldest first.

`machine.checkpoints.restore(id)` returns the whole machine (files, conversations and objects, for every member) to that checkpoint. A restore never discards history. Unsaved changes are saved as a checkpoint first, and the restored state is added as the newest checkpoint, with `restoredFrom` set to the time of the checkpoint it came from. The result's `replacedCheckpointId` is the state the restore replaced, marked `preRestore` in the list. Restore it to undo the restore. A watched file tree resets itself after a restore.

```typescript
const checkpoints = await machine.checkpoints.list();
const { replacedCheckpointId } = await machine.checkpoints.restore(
  checkpoints[0].id,
);

// Changed your mind:
if (replacedCheckpointId)
  await machine.checkpoints.restore(replacedCheckpointId);
```

Deleting a machine requires an admin of the account that pays for it, and stops any file watch held by that handle.

## Theme, icon and instructions

A machine has a theme, an icon and custom instructions of its own. The theme and icon are in every machine summary; each is written on its own:

```ts
const machine = client.machine(machineId);

await machine.settings.setTheme(theme); // null clears it
await machine.settings.setIcon(iconDataUri); // a WebP, PNG or JPEG data URI; null clears it
await machine.settings.setInstructions("Answer in Danish.");
console.log(await machine.settings.getInstructions());
```

A theme's shape is yours: the server stores any JSON object of at most 16 KiB and reads nothing in it, so validate a theme before applying one. An icon that is not a small raster picture is refused with `invalid_machine_branding`. Programs in the machine can read all three under `/etc/rool`.

The same values are still in `machine.metadata`, as the keys `theme`, `image` and `spaceCustomPrompt.text`, for clients written before these calls. Prefer the calls above: `metadata.set()` reads the whole document and writes it back, so it can undo a change someone else made at the same moment.

## Power and resources

A machine starts when something needs it and stops on its own when idle. `machine.stop()` shuts it down now, after saving its state. Editors can stop a machine. The next request that needs the machine starts it again. A request that is running in the machine when it stops, whether through `stop()`, a restore or going idle, fails with the problem code `machine_stopped` and can be retried.

`machine.getResources()` reports the machine's CPU and memory as the machine itself sees them. Reading it never starts a stopped machine, which then reports `{ running: false }`, and it does not keep a running one awake. CPU time is cumulative, so compute load from two readings:

```typescript
const a = await machine.getResources();
await new Promise((resolve) => setTimeout(resolve, 2_000));
const b = await machine.getResources();
if (a.running && b.running) {
  const load =
    (b.cpuBusySeconds - a.cpuBusySeconds) /
    ((b.uptimeSeconds - a.uptimeSeconds) * b.vcpus);
  const memoryUsed = 1 - b.memAvailableBytes / b.memTotalBytes;
}
```

`uptimeSeconds` exists for that formula and does not say how long the machine has been up. A machine that does not answer in time fails with `machine_unavailable`; try again shortly.

`machine.getStorage()` reports disk usage against the paying account's plan, split into files, conversations, objects, home folders and other. While usage is over the plan, `graceEndsAt` gives the time writes stop; they resume once usage is back under.

`machine.fetchUrl()` fetches a public HTTP or HTTPS URL through Rool and returns a normal `Response`. Non-success HTTP responses are returned rather than thrown, while private network destinations are blocked.

## Run Linux commands

`machine.exec()` runs a Bash command as the authenticated member's Linux user. The caller must be an editor. It does not grant root privileges.

```typescript
import type { MachineExecResult } from "@rool-dev/sdk";

const result: MachineExecResult = await machine.exec({
  command:
    "cd /rool-drive && python3 -c 'import sys; print(sys.stdin.read().upper())'",
  stdin: "Hello from the SDK!\n",
  timeoutMs: 30_000,
});

console.log(result.stdout);
console.log(result.stderr);
console.log(result.exitCode, result.durationMs);
```

Each request starts a new shell in the member's home directory. Use `cd` in the command when you want a different directory. Shell variables and directory changes do not carry over to subsequent calls. There is no PTY and no interactive input.

`exec()` collects the output as text and returns it when the command finishes. To receive output while the command runs, or to receive bytes that are not text, use `execStream()` with the same options:

```typescript
for await (const event of machine.execStream({ command: "make test" })) {
  if (event.type === "stdout") process.stdout.write(event.data);
  if (event.type === "stderr") process.stderr.write(event.data);
  if (event.type === "exit") console.log(event.exitCode, event.durationMs);
}
```

`stdout` and `stderr` events carry a `Uint8Array` and arrive in the order the command wrote them. The `exit` event is always the last one.

The server defaults to a 30-second execution timeout and clamps an explicit `timeoutMs` to 1,000–350,000 milliseconds. A command that reaches its timeout is ended: the reason is added to stderr, the exit code is `-1`, and the output it produced until then is kept. `stdin` is optional UTF-8 text. Nonzero command exit codes resolve normally as `MachineExecResult`; HTTP failures such as permission or request-validation errors reject with `RoolProblem`. A command that could not be started, a reply that ends before the exit, and network errors also reject, and the SDK does not automatically repeat a command after a failure.

An optional `signal: AbortSignal` cancels the request. A command given no `stdin` is then ended in the machine; a command with `stdin` runs until it finishes or reaches its timeout. The optional `asUserId` field is reserved for superadmins executing as another existing machine member; regular callers should omit it.

This requires SDK 2.0.9 or later. `exec()` in earlier versions no longer works.

The command is Bash source. Pass untrusted text through `stdin` rather than interpolating it into the command.

## Remote MCP connections

### Define custom providers on an account

Account admins define custom remote HTTPS MCP providers once on the account. `account.mcpProviders.list()` returns existing providers alongside `oauthRedirectUri` and `oauthClientMetadataUrl` for pre-registered OAuth apps (such as Microsoft Entra ID) or CIMD:

```typescript
const account = client.account(accountId);
const { providers, oauthRedirectUri } = await account.mcpProviders.list();

const provider = await account.mcpProviders.create({
  name: "Internal Tools",
  defaultConnectionName: "internal",
  description: "Internal tools and company knowledge base",
  url: "https://mcp.example.com/mcp",
  authentication: {
    type: "oauth",
    clientId: "oauth-client-id",
    clientSecret: "oauth-client-secret",
    scopes: ["api://example/mcp", "offline_access"],
  },
});

// Rotate an expiring client secret without disconnecting machines:
await account.mcpProviders.update(provider.id, {
  authentication: { type: "oauth", clientSecret: "new-secret" },
});
```

### Connect a provider on a machine

Machine editors list built-in and account-defined providers available to a machine, then connect them:

```typescript
const providers = await machine.mcpProviders.list();

// For OAuth providers:
const authorization =
  await machine.mcpProviders.startAuthorization(provider.id);
window.open(authorization.authorizationUrl, "_blank");

// For non-OAuth ("none" or "headers") account providers:
const connection = await machine.mcpProviders.connect(provider.id);
```

After OAuth consent, the backend creates the connections allowed by the granted permissions. Each one has the same `authentication.authorizationId` returned by `startAuthorization()`.

### Watch for OAuth completion

Whether you start OAuth for a provider or re-authorize an existing connection (`machine.mcpConnections.startAuthorization(connectionId)`), save the `authorizationId` returned alongside `authorizationUrl` and `expiresAt`. In the watched list, look for an OAuth connection with `authentication.authorized` set to `true` and a matching `authentication.authorizationId`. Starting again returns a new ID, so a previous consent won't match.

The watcher loads the list immediately and refreshes it after OAuth completion and other changes. There is no need to poll `get()`.

```typescript
const stopWatching = machine.mcpConnections.watch((view) => {
  renderConnections(view.connections, view.loading, view.error);
});

// When the view no longer needs live updates
stopWatching();
```

Connection summaries expose header names or OAuth authorization details, never stored header values, client secrets, or tokens. Use `clearAuthorization()` or `remove()` to manage an existing connection, or `account.mcpProviders.update()` to rotate credentials.

## Members and invites

There are two machine roles:

- **editor** — can change files and metadata, prompt agents, run shell commands and scheduled jobs, configure connectors, stop the machine, restore checkpoints, and copy it to an account they administer
- **viewer** — can read shared machine data, list members and checkpoints, use connectors, and fetch URLs

Both roles can leave the machine. Filesystem permissions still restrict access to private files.

Admins of the paying account manage the machine's name, hostname, hardware, deletion, moves, members, invites, machine images, and all WebDAV credentials. Account administration alone does not grant access to files, conversations, shell execution or connector configuration. An account admin can join a machine with `members.replaceRole(theirUserId, { role: "editor" })` when they need content access. Use [the server's permission answers](/client-and-account/#permissions), not role comparisons, to decide which controls to show.

Account admins create either a shareable link or an email invite with `machine.invites.create()`. An invite chooses the new member's role and can limit its lifetime or number of uses. Keep the returned `url`; listed invites intentionally do not reveal it again.

An app can preview an invite before sign-in with `client.invites.machine.preview(token)`. After sign-in, `client.invites.machine.redeem(token)` adds or updates the member. Account admins can list and revoke invites, change member roles, and remove members. Any machine member can also remove themselves, including the person who created the machine. On an account's machine, `members.replaceRole(userId, { role })` on an account member who is not yet on the machine adds them outright, with no invite to accept: joining the account was the acceptance. For anyone else it fails with `invite_required`. The reverse holds for machine invites: creating one for an email that is on the paying account's roster, or on one of its open account invites, fails with `account_member`; add them, or put the machine on their account invite. `members.pending()` lists, for the paying account's admins, the takers of open account invites that put them on the machine.

## Search a machine

Search chats, ordinary files, and structured objects through one API:

```ts
const machine = client.machine(machineId);
const abortController = new AbortController();
const page = await machine.search({
  query: "annual budget",
  types: ["conversations", "files", "objects"], // omit for all three
  limit: 30,
  signal: abortController.signal,
});

for (const result of page.results) {
  console.log(result.type, result.title, result.snippet);
  if (result.type === "conversations") {
    console.log(result.agentId, result.conversationId, result.turnId);
  } else {
    console.log(result.path);
  }
}

if (page.nextCursor) {
  const next = await machine.search({
    query: "annual budget",
    types: ["conversations", "files", "objects"],
    cursor: page.nextCursor,
  });
}
```

Search runs under the member's existing access rights. Conversation results
contain decoded user/assistant text and group matching messages into one result.
Files match names, paths, and UTF-8 contents; objects match JSON fields and values.
All query words must occur in the title/path or a single message/document.
Matching is case-insensitive, with title/name matches ranked ahead of body matches.

`limit` defaults to 30 and accepts values from 1 to 100. A busy server returns a
`RoolProblem` with status `429` and code `search_busy`; callers can retry later.

`incomplete: true` means a scan limit or malformed structured document
prevented a complete scan. This version does not extract PDF, Office, or image
content, and excludes hidden paths, symlinks, dependency folders, system messages,
tool activity, and reasoning fields. Search does not call an AI model. A cursor
continues the same query and types against current files; it does not freeze
results while files change.
