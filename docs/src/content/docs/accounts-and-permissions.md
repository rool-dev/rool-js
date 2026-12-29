---
title: Accounts and permissions
---

A **user** signs in. An **account** holds a plan, pays for machines and has a roster of members. A user can belong to several accounts. One is their home account.

## Select an account

For a signed-in user, `listAccounts()` returns their home account first. Each result is a snapshot. Use `client.account(id)` for operations on that account.

```ts
const [home] = await client.listAccounts();
const account = client.account(home.id);
const members = await account.members.list();
console.log(home.name, home.plan, members.length);
```

## Balances and spending

The account that owns the machine (`accountId`) pays its [rent](/machines-and-sharing/#hardware-and-rent), if any. Members of that account use its AI credits on the machine. Guests who only have access to the machine use their home account's credits.

To show a signed-in user the relevant credit balance, use the machine summary's `payingAccountId`:

```ts
const { payingAccountId } = await client.machine(machineId).get();
const payer = await client.account(payingAccountId).get();
console.log(payer.balanceCredits);
```

An account's dollar balance (`balanceUsd`) covers rent and can automatically refill low AI credits. Use `client.getPricing()` for current plans, machine types and usage rates. On the web, subscription prices use the currency your home account already pays in, or one based on your country if it has none. Pass `{ account }` to see prices for another account you belong to.

An account's machines share its storage: `storage.usedBytes` is what they hold together and `storage.totalBytes` the most they may.

- `account.fill(usd)` converts dollars from the account balance into credits.
- `account.setFillLimit(usd)` caps automatic refills in any 24 hours. Manual refills fall outside this limit.
- `account.members.setDailyLimit(userId, usd)` caps one member's paid usage on the account in any 24 hours.

For either limit, `0` blocks that spending and `null` removes the limit.

## Discover permissions

Ask the server which actions the caller can take. The answer has three scopes: global, per account and per machine. For example, a file browser can check whether to enable the upload button for the selected machine:

```ts
const acl = await client.acl.get();
const canUpload = acl.machines[machineId]?.actions["machine.files.write"] === true;
```

Use `acl.accounts[accountId]?.actions` for account actions and `acl.actions` for global ones. Only treat an explicit `true` for the target as a grant. Roles describe membership; the server decides what each role allows. An API token can have permissions with no membership at all.

A grant means you can attempt an operation. The server checks each request, and the machine's filesystem permissions still apply.

Permissions can change while the file browser is open. For a signed-in user, [watch for changes](/live-updates/#watchers) to keep the upload button up to date:

```ts
const stopAccess = client.acl.watch(({ acl }) => {
  setUploadEnabled(acl?.machines[machineId]?.actions["machine.files.write"] === true);
});
```

The watcher reports `acl: null` while permissions are unknown or if loading fails. This keeps uploads disabled until the server confirms access. Call `stopAccess()` when the browser view closes or the signed-in user changes.

When issuing an [API token](/authentication/#api-tokens), use `account.apiTokens.getGrantableActions()` to discover which actions you can delegate for the chosen target.

## Invite a member

An account invite can put someone on specific machines when they accept. The account role and the role on each machine are independent.

```ts
const invite = await account.invites.create({
  role: "member",
  machines: [{ machineId, role: "editor" }],
  maxUses: 1,
});
```

Send the returned `invite.url` privately. Your app can preview an invite with `client.invites.account.preview(token)` and accept it after sign-in with `client.invites.account.redeem(token)`.

To share just the machine, use a [machine invite](/machines-and-sharing/#share-a-machine).
