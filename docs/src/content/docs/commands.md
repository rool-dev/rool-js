---
title: Running commands
---

`machine.exec()` runs a Bash command and collects stdout and stderr as text. For example, count open tasks in a Markdown checklist:

```ts
const machine = client.machine(machineId);
const result = await machine.exec({
  command: "grep -Fc -- '- [ ]' /rool-drive/tasks.md",
});

if (result.exitCode === 0 || result.exitCode === 1) {
  console.log("Open tasks:", result.stdout.trim());
} else {
  console.error(result.stderr);
}
```

Each call starts a fresh Bash shell in your Linux user's home directory. Files persist between calls. Directory changes and shell variables last for one call.

To run a single program, [`execv()`](#run-a-program-without-a-shell) is more efficient: it starts the program without a shell.

A nonzero exit code is a result you interpret for the program you ran. Here `grep` exits with 1 when it finds no matches. A request the server refuses, such as a permission denial, throws a `RoolProblem`.

## Pass input to a program

Keep the command fixed and send user text through standard input. This keeps quotes, dollar signs and other shell syntax in the text from becoming commands.

```ts
const sorted = await machine.exec({
  command: "sort -u",
  stdin: "Maya\nSam\nMaya\n",
});
console.log(sorted.stdout);
```

## Run a program without a shell

`execv()` runs one program directly. It is more efficient than `exec()`: the machine starts the program itself, where `exec()` first starts a Bash shell to run the command. There is also no shell syntax to quote. Give the program's absolute path, then each argument as its own string. Here the text to search for is one argument, whether it holds quotes, spaces or a `$`:

```ts
const term = "R&D (draft)";
const result = await machine.execv([
  "/usr/bin/grep",
  "-rlF",
  "--",
  term,
  "/rool-drive",
]);
if (result.exitCode === 0) console.log(result.stdout);
```

The program starts in your home directory, as a shell command does, and takes the same `stdin`, `timeoutMs` and `signal` options as `exec()`. A program that isn't given by its absolute path is refused with an `invalid_exec_request` problem.

Prefer `execv()` to run a known program. Use `exec()` when you need what a shell provides, such as pipes, output redirection or `&&`.

## Stream output

For longer jobs, `execStream()` yields bytes as they arrive, then an exit event. Here's how to show a project's test output in a Node.js terminal:

```ts
for await (const event of machine.execStream({
  command: "cd /rool-drive/project && make test",
  timeoutMs: 120_000,
})) {
  if (event.type === "stdout") process.stdout.write(event.data);
  if (event.type === "stderr") process.stderr.write(event.data);
  if (event.type === "exit") console.log("Exit:", event.exitCode);
}
```

`execvStream()` takes a program and its arguments as `execv()` does, and yields the same events.

The default timeout is 30 seconds. A timeout ends the command with exit code `-1` and a message on stderr.

Pass an `AbortSignal` as `signal` to cancel the request. A command without `stdin` stops on cancellation. One with `stdin` can continue until it finishes or times out. If you lose the connection, check the machine's state before repeating work.
