---
title: Machine images
---

A machine image defines the software and system files installed on a [machine](/machines-and-sharing/). Several machines can run the same image, each with its own data.

An image belongs to an account and has numbered revisions. You can test a new revision on one machine before rolling it out to the others.

## Start from the Hub

The Rool Hub lists images people have published. Inspect the files and build recipe before using an image. The recipe contains shell commands that run as root during the build.

```ts
const hub = client.hub.machineImages;
for (const image of await hub.list()) {
  console.log(image.id, image.name, image.description);
}

const detail = await hub.get(hubImageId);
console.log(detail.recipe, detail.files);
```

Copy the image into your account, then use the copy's ID when you create a machine:

```ts
const account = client.account(accountId);
const copy = await account.machineImages.copyFromHub(hubImageId);
const created = await account.machines.create({
  name: "Print studio",
  memoryMib: 512,
  machineImageId: copy.id,
});
```

The machine follows the default revision of your account's copy. Publishing a new revision on the Hub has no effect on that copy.

## Make your own image

You can ask the agent on a machine to build one. For example:

> Make a machine image called Print studio with Pandoc and the tools to convert Markdown to PDF. Check the build and save the image to my account.

Once the agent has saved it, look up the image in the account's library:

```ts
for (const image of await account.machineImages.list()) {
  console.log(image.id, image.name, image.defaultRevision);
}
```

## Custom agents

An image can include a specialized agent alongside the standard ones. For example, ask the `rool` agent to add a reviewer to the Print studio image:

> Add an agent named `proofreader` to Print studio. Have it check proofs for spelling, inconsistent headings and missing page numbers, then report issues by page without editing the PDF. Check the build and save a new revision.

Once a machine runs that revision, select the agent with `await machine.agent("proofreader")` and [start a conversation](/conversations/#give-the-agent-a-task).

## Switch images on an existing machine

`machine.machineImage.use(imageId)` selects the image's default revision. The call returns before the switch finishes. The machine restarts with the new software and keeps its files and conversations. Use `watch()` to follow the change:

```ts
const machine = client.machine(machineId);
const stop = machine.machineImage.watch(({ state, error }) => {
  if (error || state?.error) console.error(error || state?.error);
  else if (state?.changing) console.log("Building…");
  else if (state) console.log(state.machineImage?.name ?? "Standard Rool system");
});

await machine.machineImage.use(imageId);
```

Call `stop()` when you close the view. To return to the standard Rool system, use `machine.machineImage.use(null)`.

## Roll out a revision

Saving a revision leaves running machines unchanged. To try it on one machine, ask that machine's agent to switch to the new revision. For example:

> Switch this machine to revision 2 of Print studio.

Inspect the revision with `client.machineImage(imageId).getRevision(2)`. When you're ready to roll it out, call `setDefaultRevision(2)` on the image. Machines following the default restart on revision 2. The test machine already runs it, so it resumes following the default without restarting.

To roll back, set an earlier revision as the default.

## Publish to the Hub

Published recipes and files are public. Check the revision for secrets before submitting it for review. Supply a public handle and name on your first submission:

```ts
const image = client.machineImage(imageId);
await image.submit({ handle: "paperworks", publisherName: "Paperworks" });
```

This submits the default revision. You can also pass a `revision` number. Each revision's `review` shows the status and any reviewer note.
