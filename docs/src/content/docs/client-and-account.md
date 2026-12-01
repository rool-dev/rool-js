---
title: Client and account
---

`RoolClient` is the entry point for user, account and machine operations. It adds authentication to each request. Read methods return snapshots; watchers keep their own views current.

## Authentication

Authentication is separate from the client, so choose the helper that fits the app:

- `NodeAuth` opens a browser and keeps credentials it can refresh in a local file. Import it from `@rool-dev/sdk/node`.
- `BrowserAuth` redirects to Rool and processes the return URL in `initialize()`. It keeps credentials in browser storage. Sign-in returns to the current page unless `redirectUri` supplies a fixed callback; the app then routes on from there.
- `NativeAuth` opens the same hosted sign-in with a supplied `openExternal` function. Pass deep-link returns to `handleRedirect()`; the app redeems a one-time code using its saved PKCE verifier.

Call `initialize()` before making protected requests. Pass the auth helper's `getTokens` to `RoolClient`, and normally pass `logout` as `onAuthInvalidated`. The client asks for tokens before every request, which lets the helper refresh them when needed. Apps with their own authentication can instead provide `getTokens` or `getAccessToken` directly.

### Starting and completing sign-in

Rool's hosted sign-in handles authentication. Your application starts sign-in and handles the return; it does not implement the individual authentication steps.

`BrowserAuth` and `NativeAuth` provide:

- `login(appName, params?)` and `signup(appName, params?)` to open hosted sign-in or signup.
- `loginWithEmailLink(token)` if your application receives an email sign-in token. This opens hosted authentication rather than signing in directly.
- `onAuthStateChanged(listener)` to observe sign-in and sign-out, and `logout()` to clear the local session.

The sign-in methods return `Promise<void>`. Resolving means the handoff has started, **not** that the user is authenticated. Handle errors in your UI. On web, stop the current startup path after handing off; do not start another login while navigation is pending.

On web, call `BrowserAuth.initialize()` when the application loads to process a completed sign-in return. It also supports sign-in started directly on Rool's website. On native, pass incoming auth deep links to `NativeAuth.handleRedirect(url)`, which returns `true` after completing sign-in. Use `cancelLogin()` when a native sign-in attempt is cancelled.

`setPassword()` changes the password and signs this client out on success. `requestEmailChange(newEmail)` sends a confirmation email. Both require an authenticated session.

The optional `client` configuration identifies your app and version in requests. `apiUrl` and `fetch` are mainly useful for custom environments and tests.

## Users and accounts

The signed-in person is a user. What pays, and on which plan, is an account. Every user has a home account, one of the accounts they are a member of: the one created when they signed up, until they choose another with `account(id).makeHome()`. An account with no subscription is on Standard while it is someone's home. An account's `name` is null until it first invites someone: `invites.create()` then names it after the inviter, as in "Anna's team", unless `rename()` gave it a name before. So an account with no name has one member, the user, and is theirs alone. An account holds two balances: credits (`balanceCredits`, 1,000 to the dollar), which pay for AI, and dollars (`balanceUsd`), which pay machine rent and refill the credits when they run low.

### Load user and account state

Use `getSession()` for an initial load. It returns the user, their accounts (home account first), profile, app data, machine list, and server compatibility in one response. The narrower methods are useful when refreshing one part later:

- `getUser()` returns who the user is: id, email, photo, and their total credit use.
- `getAccounts()` returns the accounts the user is a member of, each with its plan, balance, subscription, and the user's role. `getAccount(accountId)` returns one of them, or fails with `account_not_found`.
- `getProfile()` and `replaceProfile()` read or replace the editable name and marketing preference.
- `getUserAppData()` returns per-account JSON values for app state. `setUserAppData()` and `deleteUserAppData()` change one top-level key.
- `account(id).getProviders()` returns the third parties that receive content from the account's machines, with server-written disclosure copy: `always` for the processors of record and `optional` for the ones the account can turn off, each with `enabled`. The policy is the account's: on a machine it applies to everyone working there, whoever pays, so a guest on a team machine gets the team's policy. Members read it; `account(id).setProviderEnabled(id, enabled)` is for admins (`provider_not_found` for an id that is not switchable). The server enforces it inside conversations: a tool call that needs a disabled provider fails with a message naming it, and a generation only that provider could serve settles as an error turn.
- `machine(id).getModels()` returns the models a prompt on that machine can use, each with its effort levels, plus the `default` model and each model's `defaultEffort`: the plan of the account paying for the caller there (the machine's when they are on its roster, their home account otherwise) through the machine's account's provider policy. Ids and copy come from the server, so never hardcode them. Show a model selector only when there are two or more models, and an effort control only when the chosen model has two or more efforts. An effort's `cost` is relative credit use (`low`, `medium`, `high`); new values can appear without an SDK release, so treat one you don't recognize as `medium`, and an unknown `icon` as a generic icon. Fetch it when the machine opens, on `providers_changed`, and again when the user opens a selector.
- `getPricing()` returns what Rool sells, for the caller's market. It is public, so a website can show the same prices without signing in, and it changes without an app release: use it instead of hardcoding plan numbers, prices or product ids.
  - `market`: the server picks it from the caller's platform, country and any Stripe subscription they have. `stripe` sells on the web in its `currency`, `apple` through the App Store. Prices are there even where the caller may not buy; `subscriptions`, `dollars` and `teams` say what they may. Where one is false, show the price and replace the button with "not available in your country".
  - `plans`: the plans an account may be on, cheapest first. Match an account's `plan` to a plan's `id` and show the server's `name`. `subscription` carries the web `price` or the `appleProductId`, whose localized price comes from StoreKit, and is null for a plan that is not bought. `upgrades` are the plans to offer its subscribers; stepping down goes through the store's subscription management. `credits` is the start balance, the hourly refill and the cap the refill stops at. `freeMachines` is how many machines the plan gives and what each has: hardware, disk, and the three features.
  - `noPlan`: an account whose `plan` is `team` or `none` has no plan. It gets no refill and no new free machines; `creditCap` is how far its dollars refill its credits.
  - `machineTypes`: the types a rented machine may have, with the monthly rent in dollars. A rented machine has every feature, on any account.
  - `dollars`: the top-up range, when and by how much dollars refill the credits, how many days of rent the balance may go below zero, and `usdPerCredit`.
  - `usage`: what calls cost, in dollars for everyone: every model priced per million input, cached and output tokens, then images, searches, page reads and speech priced per `unit`.
- `getPlans()` is deprecated. It returns a copy of the plans frozen on 30 November 2026, for apps released before `getPricing()`, and follows no later change.
- `deleteUser()` starts deletion of the user, together with the accounts no one else is a member of.

These methods return snapshots. Use [live updates](/live-updates/) to learn when a snapshot is stale, then fetch the latest value.

The client also contains top-level helpers for greetings, Speechmatics tokens, invites, and vouchers. Machine-specific work starts with `client.machine(machineId)`.

### Permissions

`client.acl.get()` returns action-to-boolean maps at `actions`, `accounts[id].actions`, and `machines[id].actions`, including denied actions as `false`. These actions describe permissions the server enforces in general. The server authorizes every request, but depending on the route, action and backend state, permission alone does not guarantee success.

`client.acl.watch(listener)` keeps a `{ acl, loading, error }` view current. While permissions are unknown, invalidated, or failed to load, `acl` is `null`. Call the returned unsubscribe function when the signed-in user changes.

### Email access

You can prompt machines over email using your Rool account. `client.emailAccess` manages additional email addresses you can use for this. Each address must be verified through an emailed confirmation link before use. This does not change your sign-in email.

- `list()` returns the extra addresses, including pending ones. They are not included in `getSession()`.
- `requestConfirmation(email)` sends a confirmation link and returns its `EmailAccessAddress`. Calling it again for a pending address replaces the previous link; an already-confirmed address is returned without sending another email.
- `remove(addressId)` removes a pending or confirmed extra address.
- `watch(listener)` reports `{ addresses, loading, error }` and keeps the list current. It returns a function to unsubscribe.

Each address has `id`, `email`, `createdAt`, `confirmedAt`, and `expiresAt`. Dates are ISO strings. `confirmedAt` is null until confirmed; `expiresAt` is the confirmation link's expiry and becomes null on confirmation.

### Teams

A team is an account people share. `createTeam(name)` starts one with no plan (`plan` is `team`), with the user as its only admin; it is on Standard while it is someone's home, by `makeHome()` or by signing up through its invite, and has no plan again once it is no one's. Teams follow the same country rule as web sales: `getPricing().market.teams` says whether one can be started from where the user is, and `createTeam()` fails with `team_not_available` otherwise, so hide "Start a team" when it is false. `market.dollars` says the same of buying dollars: `topUp()` fails with `team_not_available` where it is false. A team has no balance of its own to start with and pays for what its members do on its machines.

`client.account(accountId)` is a handle on an account the user is on the roster of:

- `members.list()` returns the roster. `members.setRole(userId, role)` makes someone an `admin` or a `member` and returns the role the server recorded; an account always keeps one admin (`last_account_admin`). `members.remove(userId)` takes someone off the roster, and off every machine of the account. A member leaves by removing themselves. Machines they own there need another owner first (`member_owns_machines`). Someone who leaves their home gets another: the account they joined first among the rest, or a new one of their own.
- `members.setDailyLimit(userId, usd)` caps what a member, the admin included, spends on the team in any 24 hours; null lifts it (`invalid_member_limit` for anything but dollars from 0 up or null, `account_member_not_found` on an account with one member or for someone not on the roster). Each member's `spentUsd` on the roster is their charges in the last 24 hours, kept cap or no cap, and the user's own `RoolAccount` carries both figures. Spend at the cap fails as out of money until charges age out of the window.
- `invites.create({ role, email, machines })` mints an invite link, emailed when `email` is set. Any account takes invites. `machines` names machines of the team, each with a machine role, that the taker lands on when they accept and has no access to before; `invites.setMachine(inviteId, machineId, role)` and `invites.removeMachine(inviteId, machineId)` change that list on an open invite (`account_invite_not_found` once it is used, revoked or expired; `machine_not_on_account` for a machine the team does not pay for). This is how a new teammate is put on their machines: one email, no machine invites. A link invite may carry machines too, as an onboarding link. `getTeamInvitePreview(token)` and `redeemTeamInvite(token)` show and accept one.
- `rename(name)` renames the team, and `listMachines()` returns every machine it pays for, including those the admin is not a member of. Both are for admins.
- `delete()` deletes the account, for its admins, once it has no machines (`account_has_machines`) and no running subscription (`account_has_subscription`). Its roster, invites and spending history go with it, and any balance it has left is forfeit, so confirm that with the user first. Users who had it as their home get another.

Members only see the team's machines they are on. Every roster change sends `account_changed` to the members.

Someone who signs up to accept an invite gets no account of their own: the account that invited them is their home. They may start one later and move their home to it with `makeHome()`. A user who had an account before the invite keeps it as their home.

An account's admins buy its dollar balance by card: `topUp(amountUsd)` returns a Stripe Checkout URL for whole dollars in the range of `getPricing().dollars.topUp`, tax on top, and paying saves the card, except where Stripe sells as merchant of record. `setAutoRecharge({ thresholdUsd, amountUsd })` then charges that card for the amount whenever the balance falls below the threshold, which is whole dollars up to 10000, the amount in the top-up range; it fails with `no_saved_card` before the first top-up, and `stopAutoRecharge()` turns it off. An amount out of range fails with `invalid_top_up_amount`. If a recharge fails, auto-recharge turns itself off and the admins get an email. The account's `autoRecharge` and `savedCard` show the state.

When the credits fall below `getPricing().dollars.fill.belowCredits`, they are refilled from the dollar balance, up to the plan's cap and by at most `fill.maxUsd` dollars at a time. `setFillLimit(dailyLimitUsd)` sets the most this may move in any 24 hours: `null` for no limit, `0` for no refilling. The account's `fillDailyLimitUsd` shows it.

A plan gives an account a number of free machines, at the plan's type. A machine created with a type is rented instead: it pays rent from the account's dollar balance, by the second, at its type's monthly price in `getPricing().machineTypes`, and has every feature whatever the plan. `createMachine({ name, accountId, type })` sets the type, and `machine.setType(type)` changes it from the next boot; `setType(null)` makes a rented machine free again while the plan has a free machine left (`machine_limit_exceeded` otherwise, and `invalid_machine_type` on an account with no plan). Both are for the account's admins, as is copying a machine onto a team. `setType()` returns the updated summary when the caller is a machine member, or `undefined` when the admin has not joined the machine. Non-member admins can refresh the team's machine list with `client.account(accountId).listMachines()`. A type that is not in the catalog or not `available` fails with `invalid_machine_type`. A machine summary's `machineType` is the hardware it boots with, and `rented` says whether it pays rent: a free machine boots with its plan's type and pays nothing. An account adds a rented machine, or a dearer type, only while its dollar balance covers a month of rent for all its rented machines; otherwise the request fails with `insufficient_balance`, whose detail says how much to top up. AI stops when the credits are spent and no dollars are left to refill them. Rent may take the dollar balance below zero by up to a week of the account's rent, and its machines keep running meanwhile; past that none of them start, and requests that need one fail with `team_out_of_money`, until a top-up pays the debt. The account's `shutAt` says when that happened, and is null while its machines may run.

Who pays depends on the person as well as the machine. A machine summary's `payingAccountId` is the account that pays for the user's work on it: the machine's account (`accountId`) when they are on its roster, their home account otherwise. Show the balance of that account, and its name when it is a team.
