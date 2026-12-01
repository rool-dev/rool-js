---
title: Files
---

`MachineFilePath` is an absolute machine path. The SDK validates path syntax; the server decides which paths are exposed and accessible. The API currently exposes these roots:

- `/rool-drive` is the normal document and file tree. It allows nested folders and arbitrary file contents.
- `/space` holds [structured data](/structured-data/). Its collection, schema, and JSON record layout is enforced, so prefer the structured APIs when working there.
- `/home` holds per-identity home folders. Listing it returns the homes your execution identity can read; other users' private homes are omitted. Homes retain their Unix ownership and permissions.

## Read and change files

`machine.files` supports reading, writing, listing, inspecting, moving, copying, and deleting files and directories. `read()` returns a standard `Response`, so the body can be consumed as text, JSON, bytes, or a stream. `write()` accepts fetch-compatible bodies and returns the new file metadata. Set `createParents: true` when writing into new `/rool-drive` folders.

File metadata includes its kind, ETag, dates, content type and size where applicable, and the current access rules. For disk usage against the plan, use [`machine.getStorage()`](/machines-and-sharing/).

ETags prevent accidental overwrites when users, apps, or the agent edit the same file:

```typescript
const current = await machine.files.stat("/rool-drive/plan.md");
await machine.files.write("/rool-drive/plan.md", nextPlan, {
  contentType: "text/markdown",
  ifMatch: current.etag,
});
```

The write fails if the file changed after `stat()`. `ifNoneMatch: "*"` provides the corresponding create-only write. Reads also support byte ranges and cache preconditions. With `noFollow: true`, a `read()` or a `readMultiple()` path fails as not found when any part of the path is a symbolic link, so a path checked to lie inside a folder cannot read anything outside it. For batches, `readMultiple()` and `deleteMultiple()` keep a separate result for each path.

## Home files and caches

Discover accessible homes with `await machine.files.list("/home")`, then list, read or delete their contents through the same file methods. Explicit recursive home listings include hidden directories such as `.cache` and `.local`. Prefer shallow listings when browsing homes.

`/home` itself is read-only. Home directories cannot be created, deleted, moved or overwritten through DAV; their contents can be changed with the usual file and machine permissions.

## Connect an external WebDAV client

Use `machine.webdavCredentials` to connect a file manager or another WebDAV app to the machine's hostname URL. This endpoint exposes `/rool-drive` at `/`, not `/space` or `/home`.

```typescript
const credential = await machine.webdavCredentials.create({ name: "My laptop" });
// Configure the WebDAV app with credential.url,
// credential.username, and credential.password (HTTP Basic authentication).
```

The password is returned only by `create()` and cannot be retrieved later. Keep it out of logs. `list()` returns active credential metadata without passwords; `revoke(credential.id)` disconnects that credential.

These credentials do not authenticate SDK or API requests. `machine.files` uses your existing sign-in through `/v2/machines/:id/dav`, where `/rool-drive`, `/space` and `/home` are available.

Creating or using a credential requires owner, admin, or editor access. Credentials belong to the member who creates them. Owners and admins can list and revoke everyone's credentials; other members can only list and revoke their own.

For a settings screen, watch the list instead of polling:

```typescript
const stopWatching = machine.webdavCredentials.watch((view) => {
  renderCredentials(view.credentials, view.loading, view.error);
});

// When the screen closes
stopWatching();
```

## Watch an open folder or file

`list()` and `stat()` are one-shot server requests. They do not start subscriptions or retain metadata. For a live view, watch only the folders and files your UI needs:

```typescript
const stopFolder = machine.files.watchDirectory("/rool-drive/notes", view => {
  // view.entries contains immediate children, not the directory itself.
  renderFolder(view.entries, view.loading, view.error);
});
const stopPreview = machine.files.watchFile("/rool-drive/notes/todo.txt", view => {
  renderPreviewMetadata(view.entry, view.loading, view.error);
});

stopFolder(); // The preview remains live.
stopPreview();
```

Both methods return cleanup functions immediately, even before loading completes. Call them when the corresponding view closes. A directory view also exposes `directory`. Once loading finishes without an error, a null `entry` or `directory` means the path is missing. During loading or an error, do not infer deletion. Bodies are fetched separately with `read()`.

Watching a directory is shallow by default. Expanding a child folder should acquire its own watch. To intentionally watch a subtree, use `watchDirectory("/space", listener, { recursive: true })`. New folders do not trigger traversal into unopened drive or home descendants.

All scopes share one machine-wide change feed, including changes made by agents or programs inside the VM. Identical scopes also share their snapshot. Watches retry temporary errors and expose them in `view.error`. Invalid tokens reload only active scopes at their requested depths. Releasing a watch does not report deletion, and releasing the last watch stops the feed. See [live updates](/live-updates/).
