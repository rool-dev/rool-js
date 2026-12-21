---
title: Files
---

Your app, the agent and programs on the machine all see the same files. Use absolute paths:

- `/rool-drive` for documents, projects and other files you want to work on together.
- `/space` for [structured data](#structured-data).
- `/home` for Linux home directories. Which files you can open depends on the user you run as and the file permissions.

## Write and read a file

```ts
const machine = client.machine(machineId);
const files = machine.files;
const path = "/rool-drive/notes/launch.md";

await files.write(path, "Maya will send proofs on Thursday.\n", {
  contentType: "text/markdown",
  createParents: true,
});

const response = await files.read(path);
console.log(await response.text());
```

`read()` returns a standard `Response`. You can also read bytes with `arrayBuffer()` or stream a large file through `body`.

## Edit without losing someone else's changes

Suppose your app has the notes open while the agent is editing them. Keep the ETag of the version you open and send it back when you save:

```ts
const version = await files.stat(path);
const original = await files.read(path, { ifMatch: version.etag });
const edited = (await original.text()) + "Sam checked the spine width.\n";

await files.write(path, edited, { ifMatch: version.etag });
```

If the file changed, the request fails with a `RoolFileError` with status `412`. Load the latest copy and reconcile the edits. For a new file, use `ifNoneMatch: "*"` to avoid overwriting an existing one.

## Browse and organize

```ts
for (const entry of await files.list("/rool-drive/notes")) {
  console.log(entry.kind, entry.path);
}

await files.move(path, "/rool-drive/notes/print-launch.md");
```

`list()` returns immediate children. To keep an open folder up to date as files change, [watch the directory](/live-updates/#files-and-directories).

## Search

`machine.search()` searches readable files, structured objects and conversations on the machine. Limit the search to particular types when you know what you're looking for:

```ts
const page = await machine.search({
  query: "printer",
  types: ["files", "objects"],
});
for (const hit of page.results) console.log(hit.path, hit.snippet);
```

For the next page, pass `page.nextCursor` as `cursor` with the same query and types. A null cursor means there are no more pages. If `page.incomplete` is true, the search couldn't scan all the content.

## Structured data

For a task list your app can filter, define a collection and give each task its own JSON file:

```ts
await machine.collections.create("tasks", {
  fields: [
    { name: "title", type: { kind: "string" } },
    { name: "done", type: { kind: "boolean" } },
  ],
});

const task = "/space/tasks/proofs.json";
await machine.objects.create(task, { title: "Send proofs", done: false });
await machine.objects.patch(task, { done: true });
```

The schema lives in `/space/tasks/.schema.json`. It describes the records for the app and for the agent, which can update the same records with file tools. Writes that break the schema are not refused, so a record can be missing a field or hold a value of another type. Check a record's fields before using them.

```ts
const paths = await machine.objects.list({ collection: "tasks" });
const tasks = await machine.objects.getMultiple(paths);
for (const item of tasks) {
  if (item?.body.done === false) console.log(item.body.title);
}
```

A file can also be broken: cut off, or holding something other than a JSON object. `getMultiple` returns `undefined` in its place, as for a record that is gone, so one broken file does not fail the read. `get` does the same, and `collections.list` leaves out a collection whose schema file is not a collection definition.

A broken file is still there. `objects.list` returns its path, and `create` on that path fails with status `412`. `replace` overwrites it with a good record, and `remove` deletes it. `patch` and `move` need the record and fail with an error that names the file. `machine.files.read` returns whatever the file holds.

A schema file is a collection definition when it is a JSON object with a `fields` list in which each field has a name and a type. For one that is not, `collections.create` fails with status `412` and `collections.replace` writes a good definition in its place. `collections.remove` is not a repair: it deletes the collection's folder with every record in it.
