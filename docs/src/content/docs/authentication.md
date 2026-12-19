---
title: Authentication
---

For an interactive app, sign in the person using it. For a service or scheduled job, give it an [API token](#api-tokens) scoped to the work it does.

## Node.js

`NodeAuth` saves credentials locally and refreshes them as needed. Its `login()` method opens a browser and waits for sign-in.

```ts
import { RoolClient } from "@rool-dev/sdk";
import { NodeAuth } from "@rool-dev/sdk/node";

const auth = new NodeAuth();
if (!(await auth.initialize())) await auth.login("Meeting notes");

const client = new RoolClient({
  getTokens: auth.getTokens,
  onAuthInvalidated: auth.logout,
});
```

Pass the same two callbacks to `RoolClient` with the browser and native helpers below. The client asks for credentials before each request. Call `auth.logout()` to sign out locally.

### Sign in with a device code

Device login lets someone sign in from any browser, including one on their phone. It's useful for command-line tools, SSH sessions and devices without a browser. The user needs an existing Rool account.

Your app displays a URL and a short code. The user opens the URL, enters the code and approves access. Your app waits for approval, then continues as the signed-in user.

```ts
import { NodeAuth } from "@rool-dev/sdk/node";

const auth = new NodeAuth();
if (!(await auth.initialize())) {
  const login = await auth.startDeviceLogin({ clientLabel: "Meeting notes" });
  console.log(`Open ${login.verificationUri} and enter ${login.userCode}`);
  await login.waitForAuthorization();
}
```

Approval gives the app **full account access**. Ask the user to check that the codes match before approving. The optional `clientLabel` is unverified display text, not proof of who is asking. The SDK never sends your hostname automatically.

For a clickable link or QR code, use `login.verificationUri` and display `login.userCode` separately. The user must enter the code on the website. If they finish signing in from another browser, they’ll need to enter it there too.

Once approved, `NodeAuth` saves credentials on the device running your app. Create `RoolClient` as shown above. For unattended jobs, use a scoped [API token](#api-tokens) instead.

#### Waiting for approval

`waitForAuthorization({ signal })` polls until approval, denial or `expiresAt` (Unix milliseconds). `DeviceLoginError.code` distinguishes `access_denied` from `expired_token`.

Aborting the signal stops local polling only. After cancellation or a lost response, call `startDeviceLogin()` again to get a new code. Credentials are delivered only once.

## Browser

Run this on page load. By default, sign-in brings the user back to the same page, where `initialize()` picks up the result.

```ts
import { BrowserAuth, RoolClient } from "@rool-dev/sdk";

const auth = new BrowserAuth();
if (await auth.initialize()) {
  const client = new RoolClient({
    getTokens: auth.getTokens,
    onAuthInvalidated: auth.logout,
  });
  console.log(await client.listMachines());
} else {
  await auth.login("Meeting notes");
}
```

`login()` starts the redirect. Wait for the return before making authenticated requests.

## Native apps

Give `NativeAuth` your app's callback URL and a function that opens the system browser. Register your deep link handler before starting sign-in.

```ts
import { NativeAuth } from "@rool-dev/sdk";

const auth = new NativeAuth({
  redirectUri: "myapp://auth/callback",
  openExternal: openSystemBrowser,
});

onDeepLink(async (url) => {
  if (await auth.handleRedirect(url)) showWorkspace();
});

if (await auth.initialize()) showWorkspace();
else await auth.login("Meeting notes");
```

Here `openSystemBrowser`, `onDeepLink` and `showWorkspace` come from your app. Call `auth.cancelLogin()` if the user abandons sign-in.

## API tokens

A token belongs to one account. Use a signed-in client to issue it. For example, to give a reporting job access to a single machine, ask the server which actions you can grant on that machine:

```ts
const tokens = client.account(accountId).apiTokens;
const actions = await tokens.getGrantableActions({ target: "machine", machineId });
console.table(actions);
```

For this job, select the action that reads files. Pass the selected action IDs as `selectedIds`:

```ts
const issued = await tokens.create({
  name: "Weekly report",
  grants: [{ target: "machine", machineId, actions: selectedIds }],
});
```

Store `issued.token` in your service's secret store. You only receive it at creation. Keep it out of browser code and logs.

In the reporting job, use the machine ID directly:

```ts
import { RoolClient } from "@rool-dev/sdk";

const apiToken = process.env.ROOL_API_TOKEN;
if (!apiToken) throw new Error("Missing ROOL_API_TOKEN");

const job = new RoolClient({ apiToken });
const report = await job.machine(machineId).files.read("/rool-drive/tasks.md");
console.log(await report.text());
```

For a job that provisions its own machines, discover grants separately for `account` (creating machines) and `machines_created_by_token` (working on the machines that particular token creates). Use `machineId: null` in both grants.

A token normally runs as its own Linux user on each machine. Files in your private home directory may be inaccessible to it. Try the job with its own credentials.
