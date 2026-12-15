# Rool SDK

Official TypeScript SDK for Rool Machines. Published as `@rool-dev/sdk`.

## Structure

- `src/client.ts` — public client and HTTP problem handling
- `src/auth-node.ts` — Node.js login and credential refresh
- `src/types.ts` — public wire types
- `test/integration/v2/` — local integration smoke tests
- `docs/` — documentation site

## Commands

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm test:v2
pnpm docs:build
```

`pnpm test:v2` runs against a local server. Copy `.env.example` to `.env`, set the auth URL, and run `pnpm test:v2:login` once: it logs in two different throwaway accounts, a primary and a member.

Use `pnpm release <version>` to prepare a release; pushing the resulting tag publishes it.

The README is duplicated into `docs/src/content/docs/index.md`. Do not edit that generated file.

## Design

Keep the SDK a thin, typed view of backend semantics. Resolve server-owned resources by discovery. Put operations on the resource that owns them: machines expose agents, and agents own conversations.

Write public docs around the reader's task. Show the API as it is, with the behavior callers need to use it. Keep implementation details and design history out of examples and reference prose.

Prioritize developer ergonomics, consistent patterns, discoverability, and simplicity. Build API functionality in vertical slices with local integration smoke tests under `test/integration/v2/`.
