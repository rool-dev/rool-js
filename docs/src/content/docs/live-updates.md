---
title: Live updates
---

Live updates tell a client that something changed. They are not a second copy of the data: fetch the latest value after receiving an event.

## User events

`client.events.subscribe()` starts the event loop. Its first event is `resync`, signalling that the event cursor is established and any state the app cares about should be fetched. Later events identify the part that may now be stale:

| Event                     | What to refresh                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `account_changed`         | `client.account(event.accountId).get()`                                                                    |
| `profile_changed`         | `client.user.profile.get()` and `client.user.get()`                                                        |
| `email_access_changed`    | `client.user.emailAccess.list()`                                                                           |
| `user_app_data_changed`   | `client.user.appData.get()`                                                                                |
| `providers_changed`       | `client.account(event.accountId).providers.get()`, and `machine.getModels()` for each open machine of that account |
| `mcp_providers_changed`   | `client.account(event.accountId).mcpProviders.list()`                                                      |
| `machines_changed`        | `client.listMachines()` or the named machine                                                               |
| `machine_members_changed` | `machine.members.list()`                                                                                   |
| `mcp_connections_changed` | `machine.mcpConnections.list()`                                                                            |
| `webdav_credentials_changed` | `machine.webdavCredentials.list()`                                                                      |
| `conversation_changed`    | the named conversation                                                                                     |

A `conversation_changed` event names the machine, agent and conversation to refresh:

```ts
const agent = await client.machine(event.machineId).agent(event.agentId);
const chat = await agent.conversation(event.conversationId).get();
```

An `account_changed` for an account the user has left, or that was deleted, makes `account(id).get()` fail with `account_not_found`: drop that account.

Treat a `resync` event as a full reset of user and account state (for example, re-fetch `client.getSession()` or the specific resources your app holds). It also arrives later if Rool can no longer continue from the previous event.

Events may combine several quick changes, so do not use them as an audit log or count on one event per write. The loop retries temporary failures automatically. `client.events.error` exposes its current error, and polling stops after the last subscriber unsubscribes.

```typescript
const unsubscribe = client.events.subscribe((event) => {
  if (event.type === "machines_changed") refreshMachines();
});

// Later
unsubscribe();
```

## Maintenance messages

While the event loop is running, Rool may send a `maintenance` event with a
freeform `message`. The SDK automatically calls `console.warn(message)`, once
per distinct message per client instance. Subscribers also receive the event.
No application handler is needed to log these messages.

## Higher-level watchers

`client.user.emailAccess.watch()` keeps the user's [extra email addresses](/client-and-account/#email-access) current, including confirmation state. It refreshes them on `email_access_changed` and `resync`. `account.watch()` and `account.providers.watch()` keep an account and its provider policy current.

`machine.webdavCredentials.watch()` keeps [WebDAV credential metadata](/files/#connect-an-external-webdav-client) current, without passwords. `machine.mcpConnections.watch()` maintains the connection collection, including OAuth authorization state. `conversation.watch()` refreshes saved turns and follows the current run for live output. Use the lower-level event subscription only when maintaining your own state model.
