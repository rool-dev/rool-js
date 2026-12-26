---
title: Live updates
---

The SDK offers two ways to keep application state current:

- **Watchers** load a resource and deliver an updated view whenever it changes. Use them to display a folder or a conversation.
- **User events** tell you which resources may have changed. Use them when your app maintains its own state and decides what to fetch again.

## Loading initial state

For a signed-in user, `getSession()` returns a snapshot of the user, their accounts, profile, app data and machines in one request. For example, use the machine list to populate a picker:

```ts
const session = await client.getSession();
showMachinePicker(session.machines);
```

## Watchers

Once the user selects a machine, the app can watch a folder and a conversation side by side. Each callback receives the current view, including its loading and error state.

### Files and directories

```ts
const machine = client.machine(machineId);

const stopFolder = machine.files.watchDirectory("/rool-drive", (view) => {
  if (view.error) showError(view.error);
  else if (view.loading) showSpinner();
  else if (!view.directory) showMissingFolder();
  else showFiles(view.entries);
});
```

For files and directories, `error` means the metadata request failed. A separate `syncError` means live updates are interrupted. When `loading` is false and `error` is null, you can still display the snapshot. It may be out of date until the SDK reconnects and clears `syncError`. You don't need to restart the watch.

By default, a directory watch covers its immediate children. Watch each folder as the user expands it. For a file preview, `machine.files.watchFile(path, listener)` gives you the file's metadata. Fetch its contents with `machine.files.read(path)` when the ETag changes.

### Conversations

Use the agent and conversation IDs from the [selected thread](/conversations/#pick-up-a-conversation) to watch its history and the current run:

```ts
const agent = await machine.agent(agentId);
const chat = agent.conversation(conversationId);
const stopChat = chat.watch((view) => {
  showChat(view.turns, view.output, view.isRunning);
  if (view.error) showError(view.error);
});
```

Render saved messages from `turns` and the reply in progress from `output`. Replace the view on each update. The watcher follows the run and refreshes saved turns when the connection resumes.

### Other resources

You can also watch an account with `account.watch()`, its [API tokens](/authentication/#api-tokens) with `account.apiTokens.watch()` and its [machine images](/machine-images/) with `account.machineImages.watch()`. [Permissions](/accounts-and-permissions/#discover-permissions) and [MCP connections](/machines-and-sharing/#connect-an-mcp-provider) have watchers too.

## Stopping watchers

Each watch returns a function that stops that subscription. Call it when the corresponding view closes. For example, when the user switches machines, stop both watches on the previous machine:

```ts
stopFolder();
stopChat();
```

## User events

To keep the machine picker current, subscribe to user events. Here `refreshMachines()` fetches a fresh list with `client.listMachines()` and updates the picker.

```ts
const unsubscribe = client.events.subscribe((event) => {
  if (event.type === "resync" || event.type === "machines_changed") {
    refreshMachines();
  }
});
```

The feed sends `resync` when it starts and whenever it can no longer resume from the last event. On `resync`, refresh all state you maintain from the feed. A single event can cover several changes. Call `unsubscribe()` when the picker closes.

For connections between machines, `machine_access_requested` tells the person who started the command to refresh their pending requests. `machine_access_changed` means a pending request or a connection may have changed. Both events carry `accountId` and `timestamp`, not the command or an approval decision. Neither changes the caller’s permissions.

The session and user event feed require a signed-in person. For an [API token](/authentication/#api-tokens), read the resources you need directly and use `chat.follow()` to follow a run.
