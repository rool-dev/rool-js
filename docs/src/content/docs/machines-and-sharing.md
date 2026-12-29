---
title: Machines and sharing
---

A machine has its own files, conversations and members. Its Linux environment comes from a [machine image](/machine-images/). You can use the standard Rool system or choose an image from your account.

## Find a machine

Use `client.listMachines()` for a machine picker. For an inventory of machines an account pays for, use `client.account(accountId).machines.list()`. That list can include machines you haven't joined.

```ts
const machine = client.machine(machineId);
const summary = await machine.get();
console.log(summary.name, summary.accountId, summary.machineType);
```

`client.machine(id)` creates or reuses a local handle. `get()` fetches the current summary. The ID stays the same when you rename the machine or switch images.

## Create and configure

Create a machine on the [account](/accounts-and-permissions/) that will pay for it. This example uses the standard Rool system. To [start from an image](/machine-images/#start-from-the-hub), pass `machineImageId` alongside `name`.

```ts
const account = client.account(accountId);
const created = await account.machines.create({ name: "Meetings" });
const meetings = client.machine(created.id);
```

Creation always returns an ID. An API token may receive just `{ id }`. Creating a machine and working with its contents are [separate permissions](/accounts-and-permissions/#discover-permissions).

Set instructions for every [conversation](/conversations/) on this machine:

```ts
await meetings.settings.setInstructions(
  "Keep meeting notes in /rool-drive/notes. Use initials for client names.",
);
```

## Hardware and rent

Omitting `type` at creation uses one of the machines included in the account's plan. Passing a `type` rents a machine at that type's rate. To list available hardware and monthly prices:

```ts
const { machineTypes } = await client.getPricing();
for (const { type, vcpus, memoryMib, monthlyRent } of machineTypes) {
  console.log(type, vcpus, memoryMib, monthlyRent.amount, monthlyRent.currency);
}
```

**Rent continues while the machine is stopped.** Check `summary.rented` to see whether a machine incurs rent. Use `machine.setType(type)` to change hardware. If the plan has an unused slot, `machine.setType(null)` switches the machine to the plan's hardware and ends the rent.

## Share a machine

Create a link and send the returned `url` privately. The URL only appears in the creation response.

```ts
const invite = await machine.invites.create({
  role: "viewer",
  maxUses: 1,
  expiresInDays: 7,
});
```

Use `client.invites.machine.preview(token)` to show the invitation and `client.invites.machine.redeem(token)` to accept it after sign-in.

For someone already on the machine's account, `machine.members.replaceRole(userId, { role: "editor" })` adds them directly or changes their role. To see the roster, call `machine.members.list()`.

## Connect an MCP provider

`machine.mcpProviders.list()` includes built-in providers and those defined on the account through `account.mcpProviders`. For OAuth, match the authorization request to the connections it creates:

```ts
const consent = await machine.mcpProviders.startAuthorization(providerId);
const stop = machine.mcpConnections.watch(({ connections }) => {
  for (const { name, authentication } of connections) {
    if (authentication.type === "oauth" && authentication.authorized &&
        authentication.authorizationId === consent.authorizationId) {
      console.log("Connected:", name);
    }
  }
});
```

Open `consent.authorizationUrl` in the user's browser. Call `stop()` when the view closes. One consent can create several connections. For a provider that uses headers or no authentication, call `machine.mcpProviders.connect(providerId)` directly.

## Power and resources

The machine starts on demand and stops when idle. Its files and conversations persist. `machine.stop()` shuts it down immediately and interrupts running work.

`getResources()` reports CPU and memory without waking a stopped machine:

```ts
const resources = await machine.getResources();
if (resources.running) {
  console.log("Memory used:", resources.memTotalBytes - resources.memAvailableBytes);
}
```

For disk usage, `machine.getStorage()` runs on the machine and reports bytes used by files, conversations, objects and home directories, against the machine's limit. An account's machines share its storage (`account.storage`); `machine.setQuota(bytes)` sets the most one machine may take, and `machine.setQuota(null)` takes that quota off.

## Copies and checkpoints

Creating two machines from the same image gives them the same software. To also copy an existing machine's files and conversations, use `duplicate()`. The copy is independent and sharing stays with the original.

```ts
const copy = await machine.duplicate({ name: "Meeting notes experiment" });
const sandbox = client.machine(copy.id);
```

Rool takes checkpoints as the machine changes. `machine.checkpoints.list()` returns them oldest first. Restoring one affects **the whole machine, for everyone**, including files and conversations.

```ts
const { replacedCheckpointId } = await machine.checkpoints.restore(checkpointId);
```

Keep `replacedCheckpointId` when present. Restoring that checkpoint brings back the state you just replaced.
