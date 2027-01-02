<p align="center" class="sdk-brand"><a href="https://rool.dev"><img class="sdk-brand-logo" src="./assets/rool-logo.svg" alt="Rool logo" width="44" height="44"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/rool-wordmark-dark.svg"><img class="sdk-brand-wordmark" src="./assets/rool-wordmark.svg" alt="Rool" width="128"></picture></a></p>

<h1 align="center" class="sdk-title">TypeScript SDK</h1>

The official TypeScript SDK for building apps and automations with [Rool Machines](https://rool.dev).

A Rool Machine is a Linux VM in the cloud with built-in AI agents and automatic filesystem checkpoints. The SDK lets you create and manage machines, work with their files, run shell commands and start conversations with agents.

Files and conversations live on the machine. You can start a task from your app, close the app and pick up the conversation in [Rool](https://rool.dev) or from another client.

## Installation

```sh
npm install @rool-dev/sdk
```

## Connect from Node.js

`RoolClient` is the entry point to the SDK. For interactive scripts, `NodeAuth` opens a browser for sign-in, stores credentials locally and refreshes them as needed. If your app can't open a browser, use [device login](https://docs.rool.dev/authentication/#sign-in-with-a-device-code) to let the user sign in from another device.

```ts
import { RoolClient } from "@rool-dev/sdk";
import { NodeAuth } from "@rool-dev/sdk/node";

const auth = new NodeAuth();
if (!(await auth.initialize())) await auth.login("My app");

const client = new RoolClient({
  getTokens: auth.getTokens,
  onAuthInvalidated: auth.logout,
});
```

For web apps running on localhost, use [`BrowserAuth`](https://docs.rool.dev/authentication/#browser). For backend services and unattended jobs, use `new RoolClient({ apiToken })` with an [API token](https://docs.rool.dev/authentication/#api-tokens) scoped to the job.

## Create a machine

The examples below use one machine to store meeting notes and track action items. Each machine belongs to the account that pays for it. Here we use the signed-in user's home account, which `listAccounts()` returns first.

```ts
const [home] = await client.listAccounts();
const account = client.account(home.id);
const { id } = await account.machines.create({ name: "Meetings", memoryMib: 512 });
const machine = client.machine(id);
```

Save `id` so you can reconnect with `client.machine(id)`. This gives you a local handle. The VM starts on demand.

To work on an [existing or shared machine](https://docs.rool.dev/machines-and-sharing/), find its ID with `client.listMachines()`. The server reports what you can do on each machine through [`client.acl.get()`](https://docs.rool.dev/accounts-and-permissions/#discover-permissions).

## Work with an agent

An agent runs on the machine and can read and edit its files. Start by saving notes from a print planning meeting to `/rool-drive`, the machine's shared drive:

```ts
const notes = "/rool-drive/print/notes.txt";
const text = [
  "Maya will send proofs to the printer by Thursday.",
  "Sam needs to check the spine width first.",
  "Ask for a delivery date. Nobody assigned yet.",
].join("\n");
await machine.files.write(notes, text, { createParents: true });
```

Ask the agent to extract action items from the notes. An attachment is the path to a [file on the machine](https://docs.rool.dev/files/).

```ts
const agent = await machine.agent("rool");
const checklist = "/rool-drive/print/tasks.md";
const chat = await agent.prompt(
  `Turn the attached notes into a Markdown checklist at ${checklist}. ` +
  "Group tasks by owner and mark open tasks with '- [ ]'.",
  { attachments: [notes] },
);
```

`agent.prompt()` starts a conversation and returns as soon as the machine accepts the task. Wait for the run to finish before reading the file the agent wrote:

```ts
await chat.follow();
const response = await machine.files.read(checklist);
console.log(await response.text());
```

The run continues if you disconnect. To [resume the conversation](https://docs.rool.dev/conversations/#pick-up-a-conversation) later, save `chat.machineId`, `chat.agentId` and `chat.id` together.

## Run a Linux command

You can also process the checklist directly on the machine. For example, use `grep` to print just the open tasks:

```ts
const result = await machine.exec({
  command: "grep -F -- '- [ ]' /rool-drive/print/tasks.md",
});
if (result.exitCode === 0) console.log(result.stdout);
else if (result.exitCode === 1) console.log("No open tasks");
else console.error(result.stderr);
```

Each [`exec()` call](https://docs.rool.dev/commands/) starts a fresh Bash shell as your Linux user. A nonzero exit code is part of the result. Here, `grep` returns 1 when no lines match.

## Store structured data

To list meetings in the app, store a record for each meeting with its title and links to both files. A [collection](https://docs.rool.dev/files/#structured-data) defines the schema for those records.

```ts
await machine.collections.create("meetings", {
  fields: [
    { name: "title", type: { kind: "string" } },
    { name: "notes", type: { kind: "string" } },
    { name: "checklist", type: { kind: "string" } },
  ],
});

await machine.objects.create("/space/meetings/print.json", {
  title: "Print planning",
  notes,
  checklist,
});
```

The record is a JSON file at `/space/meetings/print.json`. The app can read it through `machine.objects`, and the agent can edit it with file tools. The schema describes the record for both. Writes that break the schema are not refused, so check a record's fields before using them.

## Watch for changes

If someone checks off a task in Rool while your app is open, a file watch can keep the app's view current. The watcher reports the file's metadata when it loads and whenever it changes:

```ts
const stop = machine.files.watchFile(checklist, (view) => {
  if (view.entry) console.log("Checklist version:", view.entry.etag);
});
```

Use the ETag to tell when to fetch fresh contents with `machine.files.read(checklist)`. Call `stop()` when the view closes. You can also [watch a folder or a conversation](https://docs.rool.dev/live-updates/).

## License

MIT — see [LICENSE](./LICENSE).
