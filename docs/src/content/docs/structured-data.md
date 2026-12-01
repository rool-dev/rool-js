---
title: Structured data
---

Structured data gives an app predictable records without hiding them from the machine. Each record is also a normal JSON file, so the agent and programs can read or edit the same data with file tools.

The layout is fixed:

```text
/space/tasks/.schema.json
/space/tasks/launch.json
```

A collection owns one schema and its records. Record paths have the form `/space/<collection>/<name>.json`; the JSON body contains only the record's fields.

## Collections and objects

Create the collection before writing records:

```typescript
await machine.collections.create("tasks", {
  fields: [
    { name: "title", type: { kind: "string" } },
    { name: "done", type: { kind: "boolean" } },
  ],
});

await machine.objects.create("/space/tasks/launch.json", {
  title: "Launch the app",
  done: false,
});
```

The schema is enforced for writes made through the SDK and inside the VM. Undeclared fields, missing required fields, and values of the wrong type are rejected. Besides strings, numbers, and booleans, fields can be arrays, enums, fixed literals, or references to other record paths. Wrap a type in `maybe` when the field may be absent or null.

```typescript
const taskPaths = await machine.objects.list({ collection: "tasks" });
```

Collections can be listed, read, replaced, and removed. Objects can be read individually or in batches, and created, replaced, patched, moved, or removed. These operations use file ETags so a concurrent edit is not silently overwritten.

Use `get()` or `getMultiple()` to load record bodies. For a live memory view, subscribe with `machine.files.watchDirectory("/space", listener, { recursive: true })` and refresh bodies when their metadata changes. Stop the subscription when that view closes.

## Machine metadata

`machine.metadata` is one JSON document per machine, useful for shared app settings such as a selected layout or project configuration. This differs from client user app data, which belongs to one account rather than one machine.

`get()` returns the document and `replace()` writes a whole new one. `set(key, value)` and `delete(key)` read, change one key, and replace; when two clients write at the same time the last write wins.

```typescript
const settings = await machine.metadata.get();
await machine.metadata.set("theme", "dark");
await machine.metadata.replace({ ...settings, layout: "grid" });
```

A write publishes a `machines_changed` account event for every member.
