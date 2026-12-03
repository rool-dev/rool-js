---
title: Client and account
---

`RoolClient` is the entry point for user, account and machine operations. It adds authentication to each request. Read methods return snapshots; watchers keep their own views current.

## Authentication

Authentication is separate from the client, so choose the helper that fits the app:

- `NodeAuth` opens a browser and keeps refreshable credentials in a local file. Import it from `@rool-dev/sdk/node`.
- `BrowserAuth` redirects to Rool and keeps credentials in browser storage. Sign-in returns to the current page unless `redirectUri` supplies a fixed callback.
- `NativeAuth` opens the same hosted sign-in through an `openExternal` function you supply, and completes it from a deep link.

Pass the helper's `getTokens` to `RoolClient`, and normally its `logout` as `onAuthInvalidated`. The client asks for tokens before every request, so the helper can refresh them. Apps with their own authentication can provide `getTokens` or `getAccessToken` directly.

The optional `client` configuration identifies your app and version in requests. `apiUrl` and `fetch` are mainly for custom environments and tests.

### Signing in

Rool's hosted sign-in does the authenticating. Your app starts it and handles the return. `BrowserAuth` and `NativeAuth` provide:

- `login(appName, params?)` and `signup(appName, params?)` open hosted sign-in or signup.
- `loginWithEmailLink(token)` opens hosted authentication for an email sign-in token your app received. It does not sign in directly.
- `onAuthStateChanged(listener)` observes sign-in and sign-out, and `logout()` clears the local session.

The sign-in methods return `Promise<void>`. Resolving means the handoff has started, **not** that the user is authenticated, so handle errors in your UI. On web, stop the current startup path after handing off, and do not start another login while navigation is pending.

To complete sign-in:

- **Web:** call `BrowserAuth.initialize()` when the app loads, before any protected request. It processes a completed return, including a sign-in started on Rool's website.
- **Native:** pass incoming auth deep links to `NativeAuth.handleRedirect(url)`, which returns `true` once sign-in is complete. Call `cancelLogin()` when the user abandons an attempt.

`setPassword()` changes the password and signs this client out on success. `requestEmailChange(newEmail)` sends a confirmation email. Both need an authenticated session.

## Users and accounts

The signed-in person is a **user**. What pays, and on which plan, is an **account**.

- **Home account:** every user has one, among the accounts they are a member of. It is the one created at signup until they choose another with `account(id).makeHome()`. An account with no subscription is on Standard while it is someone's home.
- **Name:** an account's `name` is null until it first invites someone. `invites.create()` then names it after the inviter, as in "Anna's team", unless `rename()` named it first. An account with no name therefore has one member and is theirs alone.
- **Balances:** credits (`balanceCredits`, 1,000 to the dollar) pay for AI. Dollars (`balanceUsd`) pay machine rent and refill the credits when they run low.
- **Data Processing Agreement:** `dpa` is null unless Rool's DPA covers the account. Otherwise `since` says from when and `basis` why: `plan` for a business plan, `grant` for cover Rool gave by hand. `until` is null while the cover lasts; an account that leaves its business plan stays covered until then.

### Loading state

`getSession()` is for the initial load: the user, their accounts (home first), profile, app data, machine list and server compatibility in one response. The narrower methods refresh one part later:

- `getUser()` returns the user's id, email, photo and total credit use.
- `getAccounts()` returns the accounts the user is a member of, each with its plan, balances, subscription and the user's role. `getAccount(accountId)` returns one, or fails with `account_not_found`.
- `getProfile()` and `replaceProfile()` read and replace the editable name and marketing preference.
- `getUserAppData()` returns per-account JSON values for app state. `setUserAppData()` and `deleteUserAppData()` change one top-level key.
- `deleteUser()` starts deletion of the user, together with the accounts no one else is a member of.

These return snapshots. Use [live updates](/live-updates/) to learn when one is stale, then fetch again.

The client also has top-level helpers for greetings, Speechmatics tokens, invites and vouchers. Machine work starts with `client.machine(machineId)`.

### Permissions

`client.acl.get()` returns action-to-boolean maps at `actions`, `accounts[id].actions` and `machines[id].actions`, with denied actions as `false`. The server authorizes every request itself, and a permitted action can still fail for other reasons, such as the state of the machine.

`client.acl.watch(listener)` keeps a `{ acl, loading, error }` view current. `acl` is `null` while permissions are unknown, invalidated or failed to load. Call the returned unsubscribe function when the signed-in user changes.

### Email access

Users can prompt machines by email from their account's address. `client.emailAccess` manages extra addresses for this. Each must be confirmed through an emailed link before use, and none of them changes the sign-in email.

- `list()` returns the extra addresses, pending ones included. They are not part of `getSession()`.
- `requestConfirmation(email)` sends a confirmation link and returns the `EmailAccessAddress`. For a pending address it replaces the previous link; for a confirmed one it returns the address without sending.
- `remove(addressId)` removes a pending or confirmed address.
- `watch(listener)` reports `{ addresses, loading, error }`, keeps the list current, and returns an unsubscribe function.

An address has `id`, `email`, `createdAt`, `confirmedAt` and `expiresAt`, with dates as ISO strings. `confirmedAt` is null until confirmed. `expiresAt` is the link's expiry and becomes null on confirmation.

## Providers and models

### Providers

`account(id).getProviders()` returns the third parties that receive content from the account's machines, with server-written disclosure copy: `always` lists the processors of record, `optional` the ones the account can turn off, each with `enabled`.

- The policy belongs to the machine's account. It applies to everyone working on that machine, whoever pays, so a guest on a team machine gets the team's policy.
- Members read it. Admins change it with `account(id).setProviderEnabled(id, enabled)`, which fails with `provider_not_found` for an id that is not switchable.
- The server enforces it inside conversations: a tool call that needs a disabled provider fails with a message naming it, and a generation only that provider could serve settles as an error turn.

### Models

`machine(id).getModels()` returns the models a prompt on that machine can use, each with its effort levels, plus the `default` model and each model's `defaultEffort`. The list is what the paying account's plan includes, less what the machine's account's provider policy turns off. [Who pays](#who-pays) depends on the caller.

- Ids and copy come from the server, so never hardcode them.
- Show a model selector only for two or more models, and an effort control only when the chosen model has two or more efforts.
- An effort's `cost` is relative credit use: `low`, `medium` or `high`. New values can appear without an SDK release, so treat an unknown `cost` as `medium` and an unknown `icon` as a generic icon.
- Fetch when the machine opens, on `providers_changed`, and when the user opens a selector.

## Pricing

`getPricing()` returns what Rool sells, for the caller's market. It is public, so a website can show the same prices without signing in. It changes without an app release, so read plan numbers, prices and product ids from it instead of hardcoding them.

- `market`: how the caller buys. The server picks it from their platform, country and any Stripe subscription they have: `stripe` sells on the web in its `currency`, `apple` through the App Store. Prices are present even where the caller may not buy. `subscriptions`, `dollars` and `teams` say what they may; where one is false, show the price and replace the button with "not available in your country".
- `plans`: the consumer plans, cheapest first. Match an account's `plan` to a plan's `id`, here or in `businessPlans`, and show the server's `name`.
  - `subscription` carries the web `price` or the `appleProductId`, whose localized price comes from StoreKit. It is null for a plan that is not bought. Where `taxOnTop` is true, tax is added to the price at checkout; otherwise the price includes it.
  - `upgrades` are the plans to offer its subscribers. Stepping down goes through the store's subscription management.
  - `credits` is the start balance, the hourly refill and the cap the refill stops at. A plan with `monthly` credits has no hourly refill: each paid month raises the credits to that amount, and credits left from the month before are not added on top.
  - `freeMachines` is how many machines the plan gives and what each has: hardware, disk and the three features.
- `businessPlans`: the business plans, in the same shape and apart from `plans`, so that a client showing only `plans` offers the consumer plans alone. They come with Rool's Data Processing Agreement and are sold on the web. An account on any consumer plan may buy one that has a `subscription`.
- `noPlan`: an account whose `plan` is `team` or `none` has no plan. It gets no hourly refill and no new free machines. `creditCap` is how far its dollars refill its credits.
- `machineTypes`: the types a rented machine may have, with the monthly rent in dollars.
- `dollars`: the top-up range, when and by how much dollars refill the credits, how many days of rent the balance may go below zero, and `usdPerCredit`.
- `usage`: what calls cost, in dollars for everyone. Models are priced per million input, cached and output tokens; images, searches, page reads and speech per `unit`.

`getPlans()` is deprecated. It returns a copy of the plans frozen on 30 November 2026, for apps released before `getPricing()`, and follows no later change.

## Teams

A team is an account people share. It pays for what its members do on its machines, and starts with no balance.

`createTeam(name)` starts one with the user as its only admin. A team has no plan (`plan` is `team`), except that it is on Standard while it is someone's home. `getPricing().market.teams` says whether the user may start one where they are; `createTeam()` fails with `team_not_available` otherwise, so hide "Start a team" when it is false.

`client.account(accountId)` is a handle on an account the user is a member of. `rename(name)` renames it, and `listMachines()` returns every machine it pays for, including those the admin is not a member of. Both are for admins.

Members only see the team's machines they are on. Every roster change sends `account_changed` to the members.

### Members

- `members.list()` returns the roster.
- `members.setRole(userId, role)` makes someone an `admin` or a `member` and returns the role the server recorded. An account always keeps one admin (`last_account_admin`).
- `members.remove(userId)` takes someone off the roster and off every machine of the account. A member leaves by removing themselves. Machines they own there need another owner first (`member_owns_machines`).
- `members.setDailyLimit(userId, usd)` caps what a member, admins included, spends on the team in any 24 hours; `null` lifts it. Spend at the cap fails as out of money until charges age out of the window. It fails with `invalid_member_limit` for anything but null or dollars from 0 up, and with `account_member_not_found` for someone not on the roster or on an account with one member.

Each member's `spentUsd` on the roster is their charges in the last 24 hours, kept whether or not they have a cap. The user's own `RoolAccount` carries both figures.

### Invites

`invites.create({ role, email, machines })` mints an invite link, emailed when `email` is set. Any account takes invites. `getTeamInvitePreview(token)` and `redeemTeamInvite(token)` show and accept one.

`machines` names machines of the team, each with a machine role. The taker lands on them when they accept and has no access before. This puts a new teammate on their machines with one email and no machine invites; a link without an email can carry machines too, as an onboarding link. On an open invite, `invites.setMachine(inviteId, machineId, role)` and `invites.removeMachine(inviteId, machineId)` change the list. They fail with `account_invite_not_found` once the invite is used, revoked or expired, and with `machine_not_on_account` for a machine the team does not pay for.

### Joining, leaving and deleting

- Someone who signs up to accept an invite gets no account of their own: the inviting account is their home. They may start one later and move their home to it with `makeHome()`.
- A user who had an account before the invite keeps it as their home.
- Someone who leaves their home gets another: the account they joined first among the rest, or a new one of their own.

`delete()` deletes the account, for its admins, once it has no machines (`account_has_machines`) and no running subscription (`account_has_subscription`). Its roster, invites and spending history go with it, and any balance left is forfeit, so confirm that with the user first. Users who had it as their home get another.

## Paying

### Dollars

An account's admins buy its dollar balance by card. `topUp(amountUsd)` returns a Stripe Checkout URL for whole dollars in the range of `getPricing().dollars.topUp`, tax on top. Paying saves the card, except where Stripe sells as merchant of record.

- An amount out of range fails with `invalid_top_up_amount`.
- Where dollars are not for sale to the caller, `topUp()` fails with `top_up_not_available`. `getPricing().market.dollars` says so beforehand.

`setAutoRecharge({ thresholdUsd, amountUsd })` charges the saved card for the amount whenever the balance falls below the threshold. The threshold is whole dollars up to 10000, and the amount is in the top-up range. It fails with `no_saved_card` before the first top-up. `stopAutoRecharge()` turns it off, and a failed recharge turns it off too and emails the admins. The account's `autoRecharge` and `savedCard` show the state.

### Credits

When the credits fall below `getPricing().dollars.fill.belowCredits`, they are refilled from the dollar balance, up to the plan's cap and by at most `fill.maxUsd` dollars at a time. `setFillLimit(dailyLimitUsd)` sets the most this may move in any 24 hours: `null` for no limit, `0` for no refilling. The account's `fillDailyLimitUsd` shows it.

`fill(usd)` moves dollars to the credits by hand, which is the only way to refill them while the limit is `0`. It takes any amount the dollar balance covers, may raise the credits past the plan's cap, and does not count toward the daily limit. An amount of zero or less, or above the dollar balance, fails with `invalid_fill_amount`. Credits do not convert back to dollars, and the hourly refill waits while the credits are above the cap.

AI stops when the credits are spent and no dollars are left to refill them.

### Machines and rent

A plan gives an account a number of free machines, at the plan's type. A machine created with a type is **rented** instead: it pays rent from the account's dollar balance, by the second, at its type's monthly price in `getPricing().machineTypes`, and has every feature whatever the plan.

On a machine summary, `machineType` is the hardware it boots with and `rented` says whether it pays rent. A free machine boots with its plan's type and pays nothing.

Setting the type is for the account's admins, as is copying a machine onto a team:

- `createMachine({ name, accountId, type })` creates a rented machine.
- `machine.setType(type)` changes the type from the next boot. It returns the updated summary, or `undefined` when the admin is not a member of the machine; `client.account(accountId).listMachines()` then shows the change.
- `setType(null)` makes a rented machine free again while the plan has a free machine left.

These fail with:

- `invalid_machine_type` for a type that is not offered, or for `setType(null)` on an account with no plan.
- `machine_limit_exceeded` for `setType(null)` when the plan has no free machine left.
- `insufficient_balance` when adding a rented machine or a dearer type and the dollar balance does not cover a month of rent for all the account's rented machines. Its detail says how much to top up.

Rent may take the dollar balance below zero by up to `getPricing().dollars.overdraftDays` days of the account's rent, and its machines keep running meanwhile. Past that none of them start, and requests that need one fail with `team_out_of_money`, until a top-up pays the debt. The account's `shutAt` says when that happened, and is null while its machines may run.

### Who pays

Who pays depends on the person as well as the machine. A machine summary's `payingAccountId` is the account that pays for the user's work on it: the machine's account (`accountId`) when they are a member of it, their home account otherwise. Show the balance of that account, and its name when it is a team.
