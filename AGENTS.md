<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project context

- [ARCHITECTURE.md](ARCHITECTURE.md) explains how Lizard works inside; read the relevant section before changing a subsystem. [README.md](README.md) covers what it does and how to configure it.
- When a change alters how something works, update the matching section of ARCHITECTURE.md; when it alters what users see or configure, update README.md. Each fact lives in one of them, never both.

# Rules

## Target databases

- Never write DDL or Lizard state to a target database. The index doctor's Apply is the only exception.
- Writes go to exactly one connection, on its write pool, with parameters or Kysely references — never concatenated identifiers. Model SQL never reaches a write-capable connection.
- A slow query must never block a fast one: batch APIs stream per-item results.

## LLM schemas

- Never use `.nullable()` or `.nullish()` in zod schemas sent to an LLM (tool `inputSchema`, `guidedToolInput`, final-tool schemas). They emit `"type": ["string", "null"]`, which Gemini/Vertex rejects. Use `optional()` from `@/lib/zod` for optional fields (accepts `null`, emits no `null` in the JSON schema), or `.catch("")` / `.catch([])` for an empty default.

## DuckDB

- Never log or render `LIZARD_DUCKDB_URL` unredacted — use `DUCKDB_TARGET_LABEL` / `redactDuckDBUrl`.
- With a DuckDB server configured, use the server — no silent local fallback (file connections are the only exception). Parameters go through `readAll`, never driver binding on a server session.
- Server attachments are shared state: name them after the connection, attach fresh once per process through `ensureAttachedOnServer`, detach on change — never per query, never `ATTACH IF NOT EXISTS` (it keeps stale credentials).
- Every query sent to a server goes through `assertAllowedOnServer` first; every server call goes through `DuckDBSession.bounded`.
- Inside a `using` scope, always `return await` — returning the pending promise disposes the session mid-query (`bad_weak_ptr`).
- Check that the community `mongo` extension is published for a DuckDB version before upgrading `@duckdb/node-api`.

## Configuration and paths

- Read every URL-valued setting through `env.url` — never `process.env` plus string slicing, or a second `resolveFromCwd`. The returned `URL` is cached and shared: copy it (`new URL(url)`) before changing it.
- Numeric settings use `env.int` / `env.number` with `{ min, max }`; out-of-range values throw at startup with a clear message, never clamp.
- Runtime file paths go through `joinRuntimePath` / `resolveFromCwd` (`lib/resolve-path.ts`), never a bare `path.join` with a runtime directory — Next's file tracer would copy sources into the standalone build.

## Data that can be lost

- No migrations for disposable data: cache formats, client cache keys, `localStorage` leftovers and old URLs just change. Only the metadata DB gets migrations.
- Use `lib/cache/` for anything that outlives a request or is shared across instances, not module-level `Map`s.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
