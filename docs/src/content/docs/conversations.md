---
title: Agents and conversations
---

An agent works on a machine. Each conversation with that agent has its own history, so you can keep a thread for each project or start a fresh one for each job.

The standard Rool system includes two agents: `rool` and `base`. A [machine image](/machine-images/#custom-agents) can customize these agents or provide additional ones. Use `machine.listAgents()` to discover which agents are available on a machine.

## Give the agent a task

```ts
const machine = client.machine(machineId);
const agent = await machine.agent("rool");
const chat = await agent.prompt(
  "Look through /rool-drive/notes and tell me which deadlines are coming up.",
  { name: "Deadlines" },
);
```

`agent.prompt()` creates a private conversation and returns it as soon as the machine accepts the prompt. The agent keeps working if you disconnect.

Listing and selecting agents both run [shell commands](/commands/) on the machine, so an [API token](/authentication/#api-tokens) needs access to run commands for this example.

## Stream an answer

Use `follow()` to listen to the current run. For example, in a terminal:

```ts
await chat.follow({
  onEvent(event) {
    if (event.type === "output.delta" && event.content.type === "text") {
      process.stdout.write(event.content.text);
    }
    if (event.type === "error") console.error(event.detail);
  },
});
```

A `completed` event with `finish: "credits"` means the run stopped because the account ran out of credits or the user reached a [spending limit](/accounts-and-permissions/#balances-and-spending).

A run can also pause before the agent is done. The closing turn then says why in plain words, and `finish` names the reason: `"steps"` after 500 steps, `"budget"` when the prompt reached its credit limit, `"balance"` when credits are running low, and `"disk"` when the machine is almost out of disk space. Send a new prompt to continue.

If there's no active run, `follow()` returns `false`. You can always read saved turns with `chat.listTurns()`. Use `chat.cancel()` to ask the agent to stop. For a [chat UI](/live-updates/#conversations), use `chat.watch()` to combine history and live output.

## Pick up a conversation

Save `chat.machineId`, `chat.agentId` and `chat.id` together. Conversation IDs are local to an agent. To let someone choose a thread, use `agent.listConversations()`.

```ts
const sameAgent = await client.machine(saved.machineId).agent(saved.agentId);
const thread = sameAgent.conversation(saved.id);
await thread.prompt("Which of those deadlines are still unassigned?");
```

To share a thread with other machine members, start it with `visibility: "shared"`. Conversation visibility and access to the files it mentions are separate.

## Give the agent context

Use `createConversation()` to set instructions before sending a prompt. Attachments refer to [files on the machine](/files/) by absolute path.

```ts
const review = await agent.createConversation({ name: "Print review" });
await review.replaceInstructions("Flag missing dates and owners in each review.");

const brief = "/rool-drive/brief.txt";
await machine.files.write(brief, "Sam will check the cover before printing.");
await review.prompt("Review this brief.", {
  attachments: [brief],
  appInstructions: "The answer appears in a narrow sidebar. Use short bullets.",
});
```

Conversation instructions stay with the thread. `appInstructions` applies to this prompt only. For guidance across conversations, use `machine.settings.setInstructions()`.

## Get JSON back

Pass a JSON Schema when your app needs a value it can use directly. Read the `json` part of the assistant's reply:

```ts
const extraction = await agent.prompt("Extract the task owner: Sam will check the cover.", {
  responseSchema: {
    type: "object",
    properties: { owner: { type: "string" } },
    required: ["owner"],
    additionalProperties: false,
  },
});
await extraction.follow();

const answer = (await extraction.listTurns()).at(-1);
if (answer?.role === "assistant") {
  const part = answer.content.find(item => item.type === "json");
  if (part) console.log(part.value);
}
```

## Models and effort

For a model picker, load `machine.getModels()`. Pass the selected `model` ID and optionally one of its `effort` IDs with the prompt. Omit both to use the machine's defaults.
