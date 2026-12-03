---
title: Conversations
---

An agent can work with files and run commands on its machine. A conversation keeps the history of the tasks and answers you exchange with that agent.

## Choose an agent

Use `machine.agent(name)` to select an agent. To show a chat picker, list each available agent’s conversations:

```ts
const agents = await machine.listAgents();
for (const agent of agents) {
  const chats = await agent.listConversations();
  for (const chat of chats) console.log(chat.agentId, chat.id, chat.name);
}
```

## Start or resume a conversation

For a quick task, create a conversation and start its first run in one call:

```typescript
const agent = await machine.agent("rool");
const conversation = await agent.prompt("Summarize the files in /rool-drive.", {
  name: "File summary",
});
```

`agent.prompt()` returns the conversation when its first prompt is accepted. To give a conversation instructions before its first run, create it explicitly:

```typescript
const conversation = await agent.createConversation({ name: "Receipt inbox" });
await conversation.replaceInstructions(
  "File receipt attachments under /rool-drive/receipts.",
);
await conversation.prompt("What receipts are still unsorted?");
```

Instructions supplement Rool's built-in machine context. Read them with `getInstructions()` and clear them with `replaceInstructions("")`.

To resume a thread, call `agent.conversation(id)`, then `conversation.prompt()`. Conversation IDs are local to each agent: save the machine ID, agent ID and conversation ID together.

## Three kinds of instructions

The agent sees three sets of instructions, each under its own heading:

- **Your app's**, sent with each prompt as `appInstructions`: how your app shows an answer, or what the user has open. They hold for that prompt's run only, so a prompt from another client is not answered under your app's rules.
- **The machine's**, set with `machine.settings.setInstructions()`: what the user wants of every conversation on the machine, whichever app or channel starts it.
- **The conversation's**, set with `conversation.replaceInstructions()`: what the user wants of this one thread.

```typescript
await conversation.prompt("Summarize the report", {
  appInstructions: "Answers are shown as Markdown. Link files as rool-machine: URLs.",
});
```

## Visibility and prompts

A conversation is **private** to its creator by default. A **shared** conversation is visible to the machine's members. Names and visibility can be changed without changing its turns.

`prompt()` returns once Rool accepts the run. The run belongs to the machine, so it continues if the client disconnects. Attachments are absolute paths to existing files on the machine; upload the file first rather than passing its bytes to `prompt()`. You can pass an empty string for `text` when sending attachments on their own.

Prompt options can select a `model` and one of its `effort` ids from `machine.getModels()` (the defaults apply when omitted; an `effort` needs its `model`), request output matching a JSON Schema, or replace a previous user turn. Structured responses appear as a `json` content part. Conversation content may also contain text, attachments, tool calls, and tool results, so consumers should switch on each part's `type`.

## Follow a run or watch a conversation

Use `follow()` when handling one current run directly. It emits output parts and a final completed, cancelled, or error event, then resolves. Calling it again can reconnect to work still running on the machine. `cancel()` asks the current run to stop.

For a UI, `watch()` is usually simpler:

```typescript
const stop = conversation.watch((view) => {
  renderConversation(view.turns, view.output, view.isRunning);
});
```

The view combines saved turns with live output and updates after reconnects or changes from another client. `loading` covers the initial read and `error` reports the current watch failure. Stop the watch when its screen is no longer active.

Use `conversation.get()` for metadata and turns together (`undefined` when not found), and `conversation.listTurns()` for saved history. Runs and conversations use the same machine permissions as other writable machine data.
