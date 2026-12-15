/**
 * Local integration test for SDK machine conversations and run streaming.
 */

import assert from "node:assert/strict";
import {
  RoolProblem,
  type MachineConversation,
  type MachineConversationContentPart,
  type MachineConversationPromptOptions,
  type MachineConversationTurn,
  type MachineRunEvent,
} from "../../../src/index.js";
import {
  createCheckedFetch,
  createHomeMachine,
  createTestClient,
  MachineCleanup,
  runSmokeTest,
} from "./harness.js";

const checkedFetch = createCheckedFetch();
const normalConversationId = `sdk-conversation-${Date.now()}`;
const cancelledConversationId = `sdk-cancel-${Date.now()}`;
let runPosts = 0;
let runStreams = 0;
let runStops = 0;
let cancellationFollowStarted = () => {};
const cancellationFollowReady = new Promise<void>((resolve) => {
  cancellationFollowStarted = resolve;
});

const observingFetch: typeof fetch = async (input, init) => {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  const isRun = /\/machines\/[^/]+\/agents\/[^/]+\/conversations\/[^/]+\/run$/.test(
    url.pathname,
  );
  const response = await checkedFetch(input, init);
  if (url.pathname.endsWith("/exec") && JSON.parse(String(init?.body)).command.includes("'stop'")) runStops++;
  if (!isRun) return response;

  if (init?.method === "POST") {
    runPosts++;
  } else if (init?.method === "DELETE") {
    assert.fail("SDK cancellation must use exec");
  } else if (response.status === 200) {
    assert(
      response.headers.get("Content-Type")?.startsWith("application/x-ndjson"),
    );
    runStreams++;
    if (url.pathname.includes(`/${cancelledConversationId}/run`)) {
      cancellationFollowStarted();
    }
  }
  return response;
};

const client = createTestClient("primary", observingFetch);
const machineCleanup = new MachineCleanup(client);

function contentText(parts: MachineConversationContentPart[]): string {
  return parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
}

function turnText(turn: MachineConversationTurn): string {
  return contentText(turn.content);
}

function assertIsoDate(value: string): void {
  assert.equal(new Date(value).toISOString(), value);
}

async function promptAndFollow(
  conversation: MachineConversation,
  text: string,
  options: MachineConversationPromptOptions,
  events: MachineRunEvent[] = [],
): Promise<{
  user: MachineConversationTurn;
  assistant: MachineConversationTurn;
}> {
  await conversation.prompt(text, options);
  assert.equal(
    await conversation.follow({ onEvent: (event) => events.push(event) }),
    true,
  );

  const turns = await conversation.listTurns();
  const user = [...turns].reverse().find((turn) => turn.role === "user");
  const assistant = [...turns]
    .reverse()
    .find((turn) => turn.role === "assistant" && turn.finish !== "tool_calls");
  assert(user);
  assert(assistant);
  return { user, assistant };
}

async function main(): Promise<void> {
  const account = await client.user.get();
  const created = machineCleanup.track(
    await createHomeMachine(client, { name: `SDK conversation routes ${Date.now()}` }),
  );
  const machine = client.machine(created.id);

  console.log("Reading the model catalog...");
  const catalog = await machine.getModels();
  const defaultModel = catalog.models.find((m) => m.id === catalog.default);
  assert(defaultModel);
  for (const model of catalog.models) {
    assert(model.efforts.some((e) => e.id === model.defaultEffort));
  }
  const lightest = {
    model: defaultModel.id,
    effort: defaultModel.efforts[0].id,
  };


  console.log("Creating and replacing conversation metadata...");
  const agent = await machine.agent("rool");
  const explicit = await agent.createConversation({
    id: `explicit-${Date.now()}`,
    name: "Explicit conversation",
    visibility: "private",
  });
  const agents = await machine.listAgents();
  assert(agents.some(agent => agent.id === "rool"));
  const base = agents.find(agent => agent.id === "base");
  assert(base);
  assert.equal(await machine.agent("base"), base);
  const other = await base.createConversation({ id: explicit.id, name: "Base chat" });
  assert.equal(other.agentId, "base");
  const row = (await base.listConversations()).find(c => c.id === explicit.id);
  assert.equal(row?.agentId, "base");
  assert.equal(row?.name, "Base chat");
  await other.delete();
  const initialConversation = await explicit.get();
  assert(initialConversation);
  assert.equal(initialConversation.name, "Explicit conversation");
  assert.equal(initialConversation.visibility, "private");
  assert.equal(initialConversation.isRunning, false);
  assert.deepEqual(initialConversation.turns, []);
  assertIsoDate(initialConversation.createdAt);
  assertIsoDate(initialConversation.updatedAt);
  assert.equal(await explicit.getInstructions(), "");
  const customInstructions = "Compare at least two sources.";
  assert.equal(
    await explicit.replaceInstructions(customInstructions),
    customInstructions,
  );
  await explicit.rename("Renamed conversation");
  assert.equal((await explicit.get())?.name, "Renamed conversation");
  await explicit.replace({ name: "Shared conversation", visibility: "shared" });
  assert.equal((await explicit.get())?.visibility, "shared");
  assert.equal(await explicit.getInstructions(), customInstructions);
  assert.equal(await explicit.replaceInstructions(""), "");
  const listedConversation = (await agent.listConversations()).find(
    (conversation) => conversation.id === explicit.id,
  );
  assert(listedConversation);
  assert.equal(listedConversation.name, "Shared conversation");
  assert.equal(listedConversation.visibility, "shared");
  assert.equal(listedConversation.isRunning, false);
  assertIsoDate(listedConversation.createdAt);
  assertIsoDate(listedConversation.updatedAt);

  console.log("Starting a detached prompt and following its run stream...");
  const events: MachineRunEvent[] = [];
  const normal = agent.conversation(normalConversationId);
  assert.equal(normal.machineId, machine.id);
  const completed = await promptAndFollow(
    normal,
    "Without using tools, say hello in one sentence.",
    lightest,
    events,
  );
  assert.equal(completed.user.userId, account.id);
  assert.equal(completed.user.role, "user");
  assert.equal(completed.assistant.role, "assistant");
  assert.notEqual(completed.assistant.finish, "tool_calls");
  assert(turnText(completed.assistant).length > 0);
  assert(events.some((event) => event.type === "completed"));

  console.log("Following matching tool calls and results...");
  const toolMarker = `sdk-tool-result-${Date.now()}`;
  const toolEvents: MachineRunEvent[] = [];
  await promptAndFollow(
    normal,
    `Use exec_shell exactly once to run printf ${toolMarker}. Then briefly report that it worked.`,
    lightest,
    toolEvents,
  );
  const toolCall = toolEvents.find(
    (event) =>
      event.type === "output.delta" &&
      event.content.type === "tool_call" &&
      event.content.name === "exec_shell",
  );
  assert(toolCall?.type === "output.delta");
  assert(toolCall.content.type === "tool_call");
  const toolCallId = toolCall.content.id;
  const toolResult = toolEvents.find(
    (event) =>
      event.type === "output.delta" &&
      event.content.type === "tool_result" &&
      event.content.id === toolCallId,
  );
  assert(toolResult?.type === "output.delta");
  assert(toolResult.content.type === "tool_result");
  assert(contentText(toolResult.content.content).includes(toolMarker));

  console.log("Settling structured output as one JSON content part...");
  const structured = await agent.createConversation({
    id: `structured-${Date.now()}`,
    visibility: "private",
  });
  const responseSchema = {
    type: "object",
    properties: { answer: { type: "integer" } },
    required: ["answer"],
    additionalProperties: false,
  };
  const structuredResult = await promptAndFollow(
    structured,
    "Return an object whose answer is the integer 7.",
    { ...lightest, responseSchema },
  );
  assert.equal(structuredResult.assistant.content.length, 1);
  const structuredPart = structuredResult.assistant.content[0];
  assert.equal(structuredPart?.type, "json");
  if (structuredPart?.type !== "json") {
    throw new Error("Structured assistant turn did not contain JSON");
  }
  assert.deepEqual(structuredPart.value, { answer: 7 });

  console.log("Watching one conversation through catch-up and live output...");
  const watched = await agent.createConversation({
    id: `watched-${Date.now()}`,
    visibility: "private",
  });
  let watchedOutput = "";
  let finishWatch = () => {};
  const watchSettled = new Promise<void>((resolve) => {
    finishWatch = resolve;
  });
  const stopWatching = watched.watch((view) => {
    if (view.output.length > 0) {
      watchedOutput = contentText([...view.output]);
    }
    const settledAssistant = view.turns.find(
      (turn) => turn.role === "assistant" && turn.finish !== "tool_calls",
    );
    if (!view.loading && !view.isRunning && settledAssistant) finishWatch();
  });
  await watched.prompt("Without using tools, say watched in one sentence.", {
    ...lightest,
    appInstructions: "Answers are shown as plain text.",
  });
  let watchTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      watchSettled,
      new Promise<never>((_resolve, reject) => {
        watchTimeout = setTimeout(
          () => reject(new Error("conversation watch did not settle")),
          30_000,
        );
      }),
    ]);
  } finally {
    if (watchTimeout) clearTimeout(watchTimeout);
  }
  stopWatching();
  assert(watchedOutput.length > 0, "conversation watch omitted live output");

  console.log("Editing and rerolling through durable user turn IDs...");
  const original = await promptAndFollow(
    normal,
    "Without using tools, reply with the single word original.",
    lightest,
  );
  const firstEdit = await promptAndFollow(
    normal,
    "Without using tools, reply with the single word first.",
    {
      ...lightest,
      replaceTurnId: original.user.id,
    },
  );
  await assert.rejects(
    normal.prompt("This must not be appended.", {
      ...lightest,
      replaceTurnId: original.user.id,
    }),
    (error) =>
      error instanceof RoolProblem &&
      error.status === 409 &&
      error.code === "replace_turn_not_found",
  );
  const secondEdit = await promptAndFollow(
    normal,
    "Without using tools, reply with the single word second.",
    {
      ...lightest,
      replaceTurnId: firstEdit.user.id,
    },
  );
  const rerolled = await promptAndFollow(
    normal,
    "Without using tools, reply with the single word rerolled.",
    {
      ...lightest,
      replaceTurnId: secondEdit.user.id,
    },
  );
  let editedTurns = await normal.listTurns();
  assert(editedTurns.some((turn) => turn.id === completed.user.id));
  assert.equal(
    editedTurns.some((turn) => turn.id === original.user.id),
    false,
  );
  assert.equal(
    editedTurns.some((turn) => turn.id === firstEdit.user.id),
    false,
  );
  assert.equal(
    editedTurns.some((turn) => turn.id === secondEdit.user.id),
    false,
  );
  assert.equal(
    editedTurns.some((turn) => turn.id === rerolled.user.id),
    true,
  );

  console.log("Replacing the first user turn...");
  const rootEdit = await promptAndFollow(
    normal,
    "Without using tools, reply with the single word root.",
    {
      ...lightest,
      replaceTurnId: completed.user.id,
    },
  );
  editedTurns = await normal.listTurns();
  assert.equal(editedTurns[0]?.id, rootEdit.user.id);
  assert.equal(
    editedTurns.some((turn) => turn.id === completed.user.id),
    false,
  );

  console.log("Cancelling a followed run through DELETE on its fixed path...");
  const cancelling = agent.conversation(cancelledConversationId);
  const cancelledEvents: MachineRunEvent[] = [];
  await cancelling.prompt(
    "Without using tools, write a detailed 2,000 word essay about ocean currents.",
    lightest,
  );
  assert.equal((await cancelling.get())?.isRunning, true);
  assert.equal(
    (await agent.listConversations()).find(
      (conversation) => conversation.id === cancelledConversationId,
    )?.isRunning,
    true,
  );
  await assert.rejects(
    cancelling.prompt("This concurrent prompt must be rejected.", {
      ...lightest,
    }),
    (error) =>
      error instanceof RoolProblem &&
      error.status === 409 &&
      error.code === "current_run_exists",
  );
  const cancelledFollow = cancelling.follow({
    onEvent: (event) => cancelledEvents.push(event),
  });
  await cancellationFollowReady;
  assert.equal(await cancelling.cancel(), true);
  assert.equal(await cancelledFollow, true);
  const cancelledTurns = await cancelling.listTurns();
  const cancelledAssistant = [...cancelledTurns]
    .reverse()
    .find((turn) => turn.role === "assistant");
  assert.equal(cancelledAssistant?.finish, "cancelled");
  assert(cancelledEvents.some((event) => event.type === "cancelled"));
  assert.equal((await cancelling.get())?.isRunning, false);
  assert.equal(
    (await agent.listConversations()).find(
      (conversation) => conversation.id === cancelledConversationId,
    )?.isRunning,
    false,
  );
  assert.equal(await cancelling.cancel(), false);

  await explicit.delete();
  assert.equal(await explicit.get(), undefined);
  await watched.delete();
  await structured.delete();

  assert.equal(runPosts, 12);
  assert.equal(runStreams, 10);
  assert.equal(runStops, 2);

  console.log("\n✅ SDK conversation route smoke tests passed.");
}

runSmokeTest(main, () => machineCleanup.cleanup());
