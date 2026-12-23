# Lizard architecture

How Lizard works inside, for contributors and coding agents. What it does and how to run and configure it is in [README.md](README.md); this file never repeats that and links to it instead. Rules that must not be broken are in [AGENTS.md](AGENTS.md).

## Principles

- **A fleet is one surface.** Data is split across many databases (one per service). Reads and analytics may span connections and engines; **writes always target exactly one connection** — no cross-connection writes, no distributed transactions.
- **Zero config.** Everything is derived from introspection. Overrides only refine; Lizard works with none.
- **Never change a target database.** No DDL, no Lizard tables, nothing installed. All Lizard state lives in its own metadata store. The single exception is the index doctor's **Apply**, run by a user with write access.
- **Model output is untrusted.** The database role and read-only execution are the security boundary, not the prompt.
- **Three stores, three lifetimes.** The metadata DB is the source of truth (never lose it); file storage holds uploads (durable); the cache is disposable and every cached value must be recomputable.
- **Stateless instances.** Anything two instances must agree on (cache, invalidation, query permits, export downloads) goes through the cache store and bus, so with Redis + Postgres metadata any number of instances can run behind a load balancer.
- **Every path is bounded.** Queries have a row limit and a timeout, fan-out has concurrency limits, and a slow item never blocks a fast one.

## Stack

| Concern | Choice |
| --- | --- |
| App | Next.js 16 (App Router) + TypeScript, React 19, Node 26 |
| UI | Tailwind + shadcn/ui on Base UI, next-themes; TanStack Table and Query; React Flow (`@xyflow/react`) for relationship diagrams |
| Charts | ECharts (`echarts-for-react`) |
| Target databases | `pg`, `mysql2`, `mongodb` — one pool per connection, separate read and write pools. Pools, embedded DuckDBs and MongoDB clients all live in a `PoolRegistry` (`app/api/database/pool/registry.ts`, an `LRUCache`): an unused entry closes on its own timer after `LIZARD_POOL_IDLE_TTL`, DuckDB registries are capped at `LIZARD_DUCKDB_MAX_INSTANCES` (least recently used closes first), and `/api/health` reports each registry's size. Inside a pool, `LIZARD_POOL_MIN_SIZE` sockets stay warm (pg `min`, mysql2 `maxIdle`, Mongo `minPoolSize`) and extras close after 30 s idle |
| Dynamic SQL | Kysely (identifiers are only known at runtime, so no compile-time ORM) |
| Federation | DuckDB (`@duckdb/node-api`), embedded or a DuckDB server |
| AI | AI SDK (`ai`) with Anthropic, OpenAI, Google and DeepSeek providers, any OpenAI-compatible gateway |
| Validation | zod 4 at every boundary (API input, AI tool input/output, config) |
| Metadata store | Kysely over SQLite (`better-sqlite3`) or Postgres |
| Cache & bus | Keyv over SQLite or Redis; `ioredis` for pub/sub and leases |
| File storage | `@minimajs/disk` — local directory or S3/MinIO |
| Auth | scrypt passwords, DB-backed sessions, OIDC via `openid-client` |

## Repository layout

```
app/
├─ (app)/                  # signed-in UI: browse, explore, ai, dashboards, views, settings, audit, profile
├─ login/                  # sign-in, setup
└─ api/                    # route handlers (thin HTTP adapters) + backend modules colocated with them
   ├─ database/            # engine layer
   │  ├─ driver.ts         #   Dialect / Driver interfaces — the seam every domain calls through
   │  ├─ registry.ts       #   engine → driver / dialect
   │  ├─ pool/             #   per-connection read/write pools, idle eviction
   │  ├─ postgres/ mysql/  #   relational dialects, pools, cancellation
   │  ├─ mongo/            #   native driver browse/CRUD/search + DuckDB SQL client
   │  └─ duckdb/           #   file connections: pool, file tables, widget casts, .duckdb cache
   ├─ ai/                  # agent, tools, prompts, provider, doctor, index doctor, chart/dashboard generation
   └─ catalog/ data/ query/ dashboards/ …
lib/
├─ introspect/             # catalog, heuristics (humanize), overrides, virtual FKs, DBML
├─ guard/                  # guardSql, expression fragment guard
├─ federation/             # DuckDB runtime, target, server guard, literals, semaphore
├─ ai/                     # doctor batching/findings, relationship verifier, index coverage
├─ metadata/               # metadata store (Kysely)
├─ cache/ bus/ storage/    # shared state (see Cache & shared state)
├─ execute.ts              # guarded single and batch execution
└─ query-cache.ts          # fresh / stale / expired result cache
config/                    # every tunable, read from env (`LIZARD_<CONSTANT_NAME>`) through config/env.ts
migrations/                # Kysely migrations for the metadata store, one file per table
seed/                      # self-contained local dev fleet (own package.json) — see seed/README.md
tests/                     # unit, database, guard, integration, evals
```

Files live with the route that uses them and move up only to the nearest shared parent. `lib/` holds what several areas share.

## Engines

All engines sit behind the `Dialect` / `Driver` interface in `app/api/database/driver.ts`. Domains (guard, AI, federation, introspection, CRUD) call through it, never into an engine folder.

- **Postgres and MySQL** share the relational path; the dialect supplies the differences (quoting, parameters, `LIKE`/`ILIKE`, casts, error codes, `RETURNING`, savepoints). Both dialects set `supportsSavepoints: true`; DuckDB sets it to `false`.
- **MongoDB** is a separate implementation: the catalog is inferred by sampling documents, browsing and search use the native driver, and every SQL path (AI, SQL mode, relationship checks, computed columns) goes through DuckDB's community `mongo` extension. Its write guard is the read user's `read` role — see README § MongoDB.
- **Documents view** (every engine, on demand; Table is always the default, and the chosen view is stored per user and table in `user_table_prefs`). The list endpoint takes `shape=documents` (`RowShape` in `app/api/data/crud.ts`), which keeps grid-only hidden columns (`hiddenInGrid`) but still drops `hidden` ones. For MongoDB, `mongoListRows` also reads with `promoteValues: false` / `promoteLongs: false`, skips promoted copies and FK labels, and returns canonical Extended JSON, so Int32, Int64, Double and Decimal128 stay distinct and large Longs keep their precision (relaxed EJSON and the default driver promotion both lose them). On SQL engines only columns with the `json` widget (native `json`/`jsonb`, or a JSON widget override) are parsed into nested values. Rendering is `react-json-tree` behind `components/browse/document-tree.tsx`, also used for JSON fields on the record page; `components/browse/bson-value.ts` decodes the EJSON wrappers into typed values, converts to relaxed JSON for copying, and masks redacted fields by dotted path (array indexes skipped, as in Mongo).
- **DuckDB file connections** — see [File connections](#file-connections).
- **Schemas exist only where `supportsSchemas(conn)` holds** (`lib/connection-files.ts`): Postgres, and DuckDB Delta/Iceberg with the Hive layout. A Postgres database whose only schema is `public` counts as having none. Every other connection (MySQL, MongoDB, file connections, flat Delta/Iceberg) has a single nameless schema whose name is `null`. `fetchCatalog` flattens those catalogs before caching, so the API, the client and DBML carry `schema: null` and tables are addressed `connection.table` (`qualifiedName` drops a `null` part). `listSchemaNames` returns `[]` for them. The metadata DB keeps `''` in its schema key columns, because they are part of primary keys; the stores write `schema ?? ""` and read `schema || null`, and nothing else sees `''`. Callers pass the schema they were given, `null` included, and `findSchemaIn` / `findTableIn` (`lib/introspect/catalog-index.ts`) resolve it: `null` on a catalog with schemas means its default (`public`, or `main` for a Hive lake), and that default name on a flattened catalog means `null`. SQL that needs a real schema gets it from `sqlSchema(conn, schema)` (`public`, `main`, or the MySQL/Mongo database name), as in `USE conn.main` for DuckDB sessions and federation; Postgres SQL targets `public` for a `null` schema (`tableRef`, `createIndexSql`). Requests leave out `?schema=` when it is `null`, and REST routes read a missing one as `null`.
- **A MySQL connection is one database.** A server with several databases registers as several connections, so a cross-database join there goes through federation.
- **Schema is optional in the browse URL** (`/browse/<connection>/<table>?schema=…`): it appears only for connections with schemas, and Postgres falls back to `public`.

## Introspection

`lib/introspect/catalog.ts` builds a catalog per connection across all non-system schemas, cached per connection (see [Cache](#cache--shared-state)) and refreshed on demand. Introspection is scoped — only what a page needs — and the catalog cache is bounded by column count.

Per table it captures columns (type, nullable, default, generated, position), primary key, foreign keys, unique and check constraints, indexes, enums, comments, a row estimate and:

- **Size** (`sizeBytes`): table + TOAST + index pages × `block_size` from `pg_class`, summed over partitions through `pg_inherits` — never `pg_total_relation_size`, which takes locks. MySQL uses `data_length + index_length`; MongoDB sums `storageSize + totalIndexSize` across every `$collStats` shard. Empty for views and never-analyzed Postgres tables. The database total comes from `/api/catalog/[connection]/size` (`pg_database_size`, a MySQL `information_schema` sum, Mongo `dbStats`), bounded by `LIZARD_DATABASE_SIZE_TIMEOUT`, `null` on failure.
- **TTL** (`ttlSeconds`) from MongoDB's `expireAfterSeconds`.

`lib/introspect/dbml.ts` turns catalog tables into DBML through `@dbml/core` for two readers. The AI gets `hints` — row estimates and guessed enum values as notes. The schema export (`/api/connections/[connection]/dbml`, `connectionSchemaDbml`) leaves them out, keeping only what the database declares, and merges the connection's own virtual relationships into each table's foreign keys before generating, so they come out as ordinary `Ref`s. Their join constants are dropped, and any that repeat a real foreign key are skipped (DBML rejects duplicates).

`lib/introspect/heuristics.ts` derives the UI from that: display column (first text non-PK column, or `name`/`title`/`label`/`email`), widget per type (FK → reference picker, enum / check-IN → select, boolean → toggle, dates → pickers, JSON → editor, long text → textarea), and readonly generated and `created_at`/`updated_at` columns. `humanize` (identifiers), `humanize.bytes` and `humanize.duration` live here too.

## Overrides and virtual relationships

Stored in the metadata store, keyed by connection / schema / table / column: label, widget, hidden, readonly, order, help, display column, hidden tables. Overrides can target a **schema pattern** (`org_*`) for multi-tenant databases.

The server applies them before the catalog leaves it (`lib/introspect/catalog-table.ts`). `/api/catalog/<connection>` returns `{ schema, tables, relations }` and carries only what browsing needs (`CatalogTable` / `CatalogColumn`, shared by server and client). Each table and column has its final values as plain fields: `widget` (the override, else the guess), `hidden`, `readonly`, `displayColumn`, the effective key as `primaryKey` (the configured one when the table has no real key), `hasDefault`, computed columns already added, and columns in their saved order. `options` keeps the stored shape, `(string | { name, label })[]`: native enum or check values come first and are labelled by the override when it names them; the client reads them with `optionValue` / `optionLabel` / `optionLabelFor`. `label` is the override label or `null`, which the client humanizes. Tables carry no `schema` and no `foreignKeys`; relations come in the `relations` list. Constraints, indexes, enum types, lengths, defaults and comments, which only the schema tab and the column dialogs show, come from `/api/catalog/<connection>/table?schema=&table=` (`loadTableDetail`), fetched by `useTableDetail` under the table's `schema-meta` key. Only editors that change overrides read the raw rows, from `GET /api/overrides?connectionId=`, cached under the connection's `schema-meta` key so the usual invalidation refreshes them too.

**Virtual foreign keys** declare relationships the database doesn't have, including across connections and engines: composite keys, value transforms, constant predicates, and `$schema` templating for tenant-local joins. They power reference pickers and labels, the relationship diagram, and are the **only** way the AI may join across connections.

The browse catalog response (`/api/catalog/<connection>`, built by `lib/introspect/schema-detail.ts`) carries one `relations` list (`lib/introspect/relations.ts`): every real foreign key and every virtual relationship touching the requested schema, including ones arriving from other schemas and connections. Patterns and `$schema` are already expanded per matching table. Each relation is only a description (`from` and `to` as `connectionId` / schema / table / columns, plus constants and `virtualId`); the client fetches related rows itself, so the server never joins. Relation ends carry no connection name: `useTableMeta` looks up names only for the other connections its relations reference (`useConnectionNames`, cached per id) and exposes them as `meta.connectionNames` for links and data requests. Column links, has-many and many-to-many on the record page, the relationship lists, the graph and the column info dialog all read this one list. The raw definitions, which the editor and pattern detection need, come from `GET /api/virtual-fks?connectionId=`.

Label, widget and flag edits are gated by team role (`usePermission().canManage`), not by connection write access.

## Data and CRUD

- **List:** server-side filter, sort and search, keyset-friendly pagination; identifiers always go through Kysely references, never string concatenation.
- **Read:** one record plus one level of related records, including cross-connection ones through virtual FKs (a second query to the other connection, merged — no join needed).
- **Write:** forms built from the schema plus overrides, validated client- and server-side, run on the connection's write pool in a transaction. Constraint errors are mapped to readable messages.
- **Timezones:** the browser's zone is validated server-side (`lib/timezone.ts` maps legacy IANA aliases) and set per session on Postgres, MySQL and DuckDB; UTC is the fallback. MySQL gets `+00:00`, never `Z`.
- Every insert, update and delete publishes a row event (`publishRowEvent`) that clears the table's suggestion caches and drives live updates. A table or record page holds one live SSE stream, which closes after its tab has been hidden for 30 seconds (`usePageVisible`) and reopens with a refetch when the tab is shown again. Browsers allow about six connections per host, so streams kept open in background tabs would stall every other request.

## Query execution and safety

The security model users rely on is in README § Security model. Internally:

- **`guardSql`** (`lib/guard/guard.ts`) is intentionally small: it rejects empty input and more than one statement, and wraps the query as `SELECT * FROM (…) AS _lizard_q … LIMIT n` so every result is capped. It does **not** decide read-only — that is enforced underneath it.
- **Read-only enforcement** is layered below the guard: Postgres and MySQL queries run on the read role inside a read-only transaction with a statement timeout (`config/database.ts`); DuckDB attaches every database `READ_ONLY` and locks its configuration and filesystem before any model SQL runs; MongoDB relies on the read user's role.
- **`assertSafeFragment`** (`lib/guard/expr-guard.ts`) guards SQL fragments that users supply for computed columns and filters.
- **On a DuckDB server**, `assertAllowedOnServer` (`lib/federation/duckdb-guard.ts`) replaces the embedded lockdown — see [DuckDB engine](#duckdb-engine).
- **Cancellation** destroys the underlying connection (`postgres/cancel.ts`, `mysql/cancel.ts`) rather than abandoning the wait.
- **Per-connection concurrency** is capped by permits (`LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION`), shared across instances through Redis leases.
- Every query and write goes to the audit log (buffered, batched — see README § Audit log retention).

## AI

The provider is picked from `LIZARD_LLM_URL` (`app/api/ai/provider.ts`). The model never receives the whole schema: it gets a name-only skeleton and calls tools (`app/api/ai/tools/`) — `search_table_or_column`, `describe_table`, `get_relations`, `preview_data`, `test_relation` — then a terminal tool (`submit_plan`, or a chart/dashboard plan) whose output is validated and executed through the same path as every other query. Progress streams over SSE and Stop aborts both the LLM call and the database work. Tool results are cached (`tool-cache.ts`).

- **Schemas sent to the LLM** must not contain type arrays (Gemini/Vertex rejects `["string","null"]`). Use `optional()` from `lib/zod.ts` — it accepts `null` without emitting it.
- **Connection doctor** (`app/api/ai/doctor/`): the model proposes relationships and labels in batches; each proposed relationship is test-queried by `lib/ai/relationship-verifier.ts`. Every batch has its own deadline, concurrency limit and client pool; each probe is capped by `LIZARD_LLM_DOCTOR_PROBE_TIMEOUT` (default 15s, max 30s) and a timed-out probe is reported as unchecked, so one un-indexed table can't stall the phase. A permit is released only when its probe actually settles. Applying findings writes virtual FKs and labels to the metadata store only.
- **Index doctor** (per dashboard): panel SQL is grouped per connection and batched to the model (`LIZARD_LLM_INDEX_DOCTOR_BATCH_*`), then every suggestion is re-checked deterministically against the live catalog (`lib/ai/index-coverage.ts`): indexes already covered (same leading columns) are dropped and overlapping ones merged. Output is one SQL script; **Apply** runs it statement by statement on the write role.
- **Dashboard generation** plans panels, runs every query and sends failures back with the real error to be fixed.

## Charts and dashboards

A chart spec is declarative and serializable — query, connection set, chart type, fields — so it survives reloads and can be edited by hand or by the AI. One-click charts are picked from the result's shape (time series, comparison, single value, or a table). Dashboards are pages of blocks (table, chart, pivot, kanban, gallery, details) with URL-backed variables, an optional date range, tags, versions (capped at 100, restorable) and JSON import/export. A pivot block reshapes the query result in the browser (`lib/charts/pivot.ts`, capped at 50 columns) and renders it with the table grid; it runs no extra query. Rows are section headers stored as `{ id, title, y, collapsed }`: a row owns the panels between its `y` and the next row's (`lib/dashboard-rows.ts`), so nothing lists panel ids and collapsing only hides panels, never moves them. `collapsed` is the starting state; each viewer's own toggles are a user pref keyed by row id, and edit mode always shows every row expanded.

Saving — keep these properties when changing it:

- **One write per save.** Edit mode and JSON import send the whole panel set, rows, variables and options to `PUT /api/dashboards/:id/content`, which `saveDashboardContent` applies in one transaction; there are no per-panel write endpoints. Creating a dashboard (new, from a query, duplicate, import) inserts its panels in the same transaction.
- **Every content change is a version.** `updateDashboard`, `saveDashboardContent` and restore snapshot the dashboard when its export changed, so settings edits and restores can be rolled back too; owner, tag and audience changes aren't content and add none.
- **Rows only point at live panels.** Saves drop panel ids that no longer exist from `options.rows[].panelIds`. Panel positions are whole numbers inside the 12-column grid (`panelPositionSchema`).
- **Drafts survive a reload.** While edit mode has unsaved panel or row changes, they're mirrored to `localStorage` under `dashboard.drafts.<dashboard id>` and restored the next time edit mode opens. A draft is only restored if the saved dashboard hasn't changed since it was taken; otherwise it's dropped with a notice, so it can never overwrite someone else's save. Saving or discarding clears it. Variable and date values don't need this: they're in the URL.
- **Auto-picked values aren't edits.** The first option a required select picks for itself never marks the dashboard as changed and is never saved as its default.

Execution — keep these properties when changing it:

- **One streamed batch per group.** The browser groups queries (`query-batch-loader.ts`) and the route streams one SSE event per panel as it finishes. Never return a batch as one all-or-nothing body. Saved dashboard panels go to `/api/dashboards/:id/panels/run` as `{ panels: [ids], variables: { name: value } }`. The server checks dashboard access rather than connection access, loads the saved SQL and fills in the variables itself (`withVariableValues` + `substituteVariables`), so viewers never send SQL. Unsaved drafts in edit mode, and anything outside a dashboard, still post SQL to `/api/query/batch` with a connection-access check. Variable dropdowns on a saved dashboard use `/api/dashboards/:id/variables/:name/options` the same way, sending the values of the variables their option query references, so one variable's options can depend on another's value. Changing a variable clears the variables whose options depend on it.
- **Templates go through one module.** `lib/template.ts` is the only file that imports `liquidjs`. It exposes `template(content, data, dialect)`, `templateVariables` (which variables a query uses), and `TemplateVariableError`, an engine-neutral error naming an undefined variable. One Liquid engine per quoting style (Postgres/DuckDB, MySQL, MongoDB) is created at load. Parsed templates (after the `[[ ]]` rewrite) are kept in an in-process `lru-cache` keyed by dialect and query text, so a query is parsed once and only rendered after that; the key includes the dialect because Liquid binds filters at parse time. Liquid runs with `${ }` as the output delimiter, an empty in-memory `templates` map (so `include`/`render` never read files), `ownPropertyOnly`, strict variables and filters, and `lenientIf` (an undefined variable is false in `{% if %}` and `null` for `default`). `[[ … ]]` is rewritten to `{% if a and b %}` over the variables it uses, skipping quoted strings (a doubled quote stays inside the string; a backslash is an ordinary character in every dialect, so backslash-escaped quotes are left to `{% if %}`) and comments. `lib/dashboard-variables.ts` supplies the SQL side: empty variables are left out of the scope, so using one bare throws, which it turns into `MissingVariablesError` ("Select … first") for a known variable or an unknown-variable error. Output is inserted unescaped (a list joins with `,`); the `quote` and `ident` filters call `quote` / `ident` in `lib/database/query.ts`, which compiles `sql.lit` / `sql.id` directly with Kysely's Postgres or MySQL query compiler (runs in the browser too; numbers stay bare), or `JSON.stringify` for MongoDB.
- **Panels run once per real input.** Variables are read from the URL during the first render. The URL holds only values that differ from the saved defaults, so links follow later default changes for anything the sender didn't touch. A panel's cache key holds only the variables its SQL references. Variables are never required on their own. A query requires whatever it uses outside `[[ ]]` and `{% if %}`, and there's no separate analysis for it: rendering throws `MissingVariablesError` for the first empty variable used bare. The browser renders to decide that a panel (or option query) should wait, and `/panels/run`, the options route and AI validation catch the same error, so they all answer "Select … first" instead of running. A multi-select applies its selection when the dropdown closes. It has no "All" value: an empty selection is the only "everything" state, and the panel SQL decides what it means (`[[ ]]` drops the filter, a bare `in (${x})` becomes `in (NULL)` and matches nothing). Saving rejects duplicate names, the built-in names (`datetime`, `q`, and Liquid's literals `empty`, `blank`, `nil`, `null`, `true`, `false`), and option queries that depend on themselves or on each other in a loop, since those would wait for ever.
- **Shared work queue.** `runGuardedQueryBatch` (`lib/execute.ts`) runs up to the per-connection concurrency of workers, each holding one read connection in a read-only transaction and pulling the next query from a shared queue, so a slow query never strands others. Read pools must stay larger than the worker count.
- **Savepoints isolate panels** on Postgres and MySQL (`<APP_SLUG>_batch_<n>`), so one failing panel doesn't abort the transaction. DuckDB has no savepoints and runs panels without them (`supportsSavepoints`).
- **Fresh → stale → expired cache** (`lib/query-cache.ts`): fresh for the panel's `cacheSeconds`, then served instantly for `LIZARD_QUERY_STALE_SECONDS` while one background refresh runs. Only a cold cache makes a viewer wait.
- **No duplicate cold runs.** Identical queries in a batch run once, a query already running for another batch is awaited (`batchFlights`), and single queries use `SingleFlight`. If the shared run fails, the waiter runs the query itself.

## Federation

A query spanning connections — or touching MongoDB at all — runs on DuckDB: each involved connection is `ATTACH`ed read-only with its read credentials (Postgres and MySQL natively, MongoDB through the community `mongo` extension), one statement runs across them, and filters are pushed down. The actor may only attach connections they can read. How it looks to users: README § Cross-database queries.

The `mongo` extension is published per DuckDB release. Before upgrading `@duckdb/node-api`, check that `community-extensions.duckdb.org/v<version>/<platform>/mongo.duckdb_extension.gz` exists — 2.0.1 shipped without it, so the package is pinned to `2.0.0-r.1`.

### DuckDB engine

`LIZARD_DUCKDB_URL` is parsed into a target (`lib/federation/duckdb-target.ts`) and applied in `lib/federation/duckdb-runtime.ts`: `memory://` (embedded, private per query), `file:///dir` (embedded, spills to `temp_directory`), or `http(s)://:<token>@host:port` (a DuckDB server over the Quack protocol). User-facing behaviour: README § DuckDB engine.

Facts established against DuckDB 2.0 (`tests/integration/duckdb-server.test.ts`):

- Only `quack:host:port` is a client URI; `http://…` would be read as a remote file. Lizard maps `http(s)://` to it. Local hosts default to HTTP and others to HTTPS; `DISABLE_SSL true` on `ATTACH` is the only working override.
- After `CONNECT`, `INSTALL` and `ATTACH` run on the server and are visible to every session.
- Driver-bound parameters are not carried. `PREPARE` + `EXECUTE(<literals>)` + `DEALLOCATE` as separate calls works — `readAll` does that, rendering values with `toDuckDBLiteral` (`lib/federation/duckdb-literal.ts`).
- Client interrupts don't stop server work; a cancelled statement runs to completion.
- There's no per-session sandbox (`disabled_filesystems`, `lock_configuration` are global only), so every query is parsed with `json_serialize_sql` and rejected by `assertAllowedOnServer` if it names a catalog outside its connections or calls a file, environment or remote-access function.

How the server is used:

- One shared client attaches the server as `lizard_server` and re-attaches after a failure. Each query opens a bounded session (`openServerSession`) and `CONNECT`s.
- **Attach once per process, fresh:** `ensureAttachedOnServer` is a per-connection singleton that runs `DETACH IF EXISTS` + `ATTACH` (+ the engine's `INSTALL`/`LOAD`) on first use. Restarts, replicas and failed `CONNECT`s therefore re-attach with current credentials. A connection change queues the old name for detaching on the next server connection.
- `DuckDBSession.bounded` races work against the federation timeout and the caller's signal; disposal waits for in-flight work, because closing a DuckDB connection mid-query crashes natively.
- `MongoDuckdbClient` runs on the server when one is configured (same attach and guard, then `USE <conn>.<db>`), otherwise on the pooled embedded instance (`mongo/duckdb-pool.ts`).
- **Stays embedded in server mode:** only queries touching a file connection, because the file cache is on Lizard's disk.

## File connections

A connection can be an uploaded file (engine `duckdb`), offered only when `LIZARD_STORAGE_URL` is set. Accepted types are in `lib/connection-files.ts`.

- Stored as `<extension>/<uuidv7>.<extension>`; the label defaults to the file name and the name to its snake_case. **Replace file** swaps the stored file; the old one is deleted when nothing references it.
- Header-row choice for CSV/TSV/XLSX is stored in the connection's `options` (`filename=…&header=true|false`) and always passed to DuckDB — never auto-detected, which fails on all-text sheets.
- One table per file; each XLSX sheet is a table. Tables are views in DuckDB's `main` schema, which Lizard never shows; they are addressed `connection.table`. XLSX loads as `VARCHAR`; a column widget drives a cast (`duckdb/file/widget-casts.ts`).
- The file is materialized once into a read-only `.duckdb` keyed by connection + file + widget signature (`duckdb/file/cache.ts`); with Redis the built file is shared with other instances (up to `LIZARD_FILE_CACHE_SHARE_MAX_BYTES`). A leased per-connection instance (`duckdb/pool.ts`) is retired when the connection or its overrides change.
- Storage settings are applied per connection in `prepareStorage` (`duckdb/storage/helpers.ts`), never as instance config: they then work on a local instance and on a DuckDB server alike, and only storages that need an extension load it. Azure uses DuckDB's curl transport (`azure_transport_option_type`), set globally right after `LOAD azure` so connections opened later on the same instance inherit it; the default transport fails TLS where it can't find the CA certificates, as in slim Linux images.
- A connection URL is `<format>://<storage>/<path>`. `joinLocation` (`lib/data-storage/location-rules.ts`) joins the location and the path with exactly one `/`: a trailing `/` on the location and leading `/`s on the path are dropped first, so `s3://lake` and `s3://lake/` with `sales` or `/sales` all read `s3://lake/sales`. Both are saved as typed; the single slash is applied only when reading (`joinStoragePath`) and displaying (`storageUrlLabel`). The connection form shows the joined result. A cloud location is saved as typed and is also the secret's `SCOPE`.
- A local location must be a `file://` URL (`file://./files/` relative to `LIZARD_DATA_ROOT`, or `file:///abs/path`), parsed with the same `fileUrlPath` as `env.url`, and saved as `file://` plus the resolved absolute path (`file:///data/files/`), keeping a trailing `/` if typed, so the form shows and re-saves exactly what's stored. An empty location is the data root with a trailing `/`. Every joined local path drops the `file://` prefix, is resolved again, and is refused if it leaves the data root.
- A cloud storage's location may be a bare scheme (`s3://`, `gs://`, `az://`; an empty location becomes one), covering the whole account. `resolveStorageUrl` then requires the connection path to name the bucket or container. `abfss://` always needs its container, since the account lives in the host. Test connection (`canTestLocation`) only runs for a location that ends with `/` and isn't a bare scheme, or for a local data root: it needs one folder to list.
- Lake connections (`delta://`, `iceberg://`) find tables by globbing for the format's log folder (`duckdb/storage/tables.ts`). The `layout` option picks one of three modes (default `flat`): `flat` reads only direct child folders (`*/`), all in `main`; `recursive` also reads subfolders (`**/`), all in `main` with the relative folder path segments joined by `_` (`sales/orders` → `sales_orders`); `hive` reads subfolders with the parent folders as schemas and the last segment as the table name (`sales/orders` → `sales.orders`). A connection pointed directly at a table is named from its path relative to the storage location (last segment for `hive`). Recursive listing on object storage reads every object under the root, so discovery is cached per connection name and layout for `LIZARD_LAKE_TABLES_CACHE_TTL_SECONDS` (default 4 h). An empty result is never cached. Tables nested inside another table's folder are skipped; shallower tables win name clashes. Folders with a path segment starting with `$` or `_$` (cloud provider temp folders such as `_$azuretmpfolder$`) are ignored.
- Each Delta table is attached as its own hidden catalog (`ATTACH … AS <connection>__<table> (TYPE delta, PIN_SNAPSHOT)`), and the connection's catalog holds a view over it; Iceberg tables are views over `iceberg_scan`. A pinned snapshot keeps the Delta log read once instead of on every query, so a connection's DuckDB instance shows the same table version until it is rebuilt. The instance's signature includes a time bucket of `LIZARD_LAKE_SNAPSHOT_TTL_SECONDS` (default 1 h), so the next query after a bucket ends rebuilds it with new commits; federated queries attach fresh each time. A table whose view can't be created is detached again, because introspection reads every attached catalog. Which formats attach and pin is set per format in `lib/storage-formats.ts` (`attachType`, `pinSnapshot`).
- **Refresh tables** on a connection (`POST /api/settings/connections/:id/refresh`) drops that cache, retires the connection's DuckDB instance and invalidates its catalog. It only clears the instance it hits; other instances pick up new tables when their cache entry expires.
- File connections are read-only: browse, AI, charts and dashboards work; writes don't.

## Cache & shared state

`lib/cache/` is the only cache API — use it instead of module-level `Map`s for anything that outlives a request or is shared across instances.

- **`cache`** — the Keyv instance, namespace `APP_SLUG` (`lib/brand.ts`). Store failures are logged, never thrown into a request.
- **`cached(key, fn, { ttl })`**, `cached.revalidate`, `cached.invalidate` — read-through; `ttl` may be a function of the value (connection status: 30s healthy, 5s failing). Hash unbounded inputs with `hashKey(...)`. A cache failure degrades to a miss.
- **`cacheNamespace(name)`** — O(1) clear by bumping an epoch in the key (`ns:<name>:<epoch>:<key>`).
- **Invalidation is part of the write path:** `invalidateCatalog` on connection edit or refresh (and bumps a generation so an in-flight introspection can't write a stale catalog back); per-table suggestion namespaces on every row write; connection status on save and delete.
- **Bus** (`lib/bus`): an `EventTarget` that fans out over Redis pub/sub — live row events, cross-instance invalidation, and `connection-change` (fired after a connection's edit or delete commits; `onConnectionChange` listeners close pools and drop catalogs). With Postgres metadata, the in-memory metadata caches (`memo` in `lib/metadata/cache.ts`, one `LRUCache` each) stay coherent through `LISTEN`/`NOTIFY`, and every entry also expires after the metadata cache TTL so a lost notification heals itself.
- **Per-user client cache** (`request.cache`, `/api/cache`, capped by `LIZARD_CLIENT_CACHE_MAX_BYTES`) replaces `localStorage` for state that follows a user across devices.
- Disposable data is never migrated: cache formats, client cache keys and old URLs just change.

## Metadata store

Chosen by `LIZARD_METADATA_URL` (README § Metadata database). All access goes through Kysely (`lib/metadata/db.ts`) so one set of queries serves SQLite and Postgres; the few dialect differences sit behind small helpers. Multi-statement writes run in transactions. Preference and row-history writes go through `createBatchedTransaction` (`lib/metadata/transaction.ts`), which queues them and commits all pending ones in one transaction per interval (`LIZARD_PREFS_FLUSH_INTERVAL` / `LIZARD_HISTORY_FLUSH_INTERVAL`, default 1s) or batch size. Preference callers await their batch commit; history writes are fire-and-forget (`history.save` returns immediately) and history reads flush first. Each write runs in its own savepoint so one failure doesn't roll back the batch, and shutdown flushes anything still queued. History reads, backup export/restore, connection/user deletion and cleanup flush pending writes first. Migrations in `migrations/` (one `<Date.now()>_<table>.ts` per table, registered in `migrations/list.ts`) run at startup on either backend, under an advisory lock on Postgres. To retire a table, delete its migration file but keep its name in the list as `{ async up() {} }`: Kysely refuses to start when a migration a database already ran is missing. The old table stays in existing databases, unused.

Tables, by area:

- **Connections:** `connections` (engine `postgres | mysql | mongo | duckdb`, read and write credentials encrypted with `lib/crypto.ts`; a file connection's `host` is its storage key), `connection_tags`.
- **Console:** `table_overrides`, `column_overrides`, `columns` (computed columns), `virtual_fks`, `saved_views`, `explore_views` (`name` is the title and `connections` holds the connection ids, like `panels`), `record_comments`, `histories`.
- **Per-user preferences:** `user_prefs`, `user_conn_prefs`, `user_table_prefs`, `user_column_prefs`.
- **Dashboards:** `dashboards`, `panels` (`title` and `connections`, a JSON array of connection ids, are the only copy of those fields; `chart_spec` holds just the query text, dialect and view. Panels run, check access and are grouped by the ids. The client and every API work in connection ids, and the connection picker only holds ids. Names exist only on the server: AI routes turn the scope's ids into names for the model and turn the plans and panels they send back into ids, and dashboard export JSON (`/api/dashboards/[id]/export`) shows names for panels and variables. Version snapshots and `dashboards.variables` store ids, and restoring a version uses the snapshot's ids as they are. Import and `PUT …/export` resolve every connection key by id or by name, so both exported JSON and copied snapshots work; variables are rewritten to ids whenever a dashboard is saved, so old name-based variables keep working), `dashboard_teams` (a dashboard's audience: Private is `shared = 0` with no teams, Team is `shared = 0` with teams, Public is `shared = 1`), `dashboard_versions`, `dashboard_pins`, `dashboard_tags`, `tags`.
- **Access:** `users` (no role column — admin is membership of the `admin` team; empty `password_hash` for SSO-only accounts), `sessions`, `user_identities` (OIDC issuer + subject), `teams`, `team_members` (`reader | editor | manager`), `team_connections` (`read | write`), `team_labels`, `team_tags`.
- **Audit:** `audit_log`.

## Auth and SSO

Modes, provider setup and role mapping are in README § Sign-in and single sign-on. Internals:

- `config/auth.ts` resolves the mode; contradictory settings stop startup (`instrumentation.ts`). `LIZARD_SSO_URL` is parsed once and its secret never logged.
- Session lifetime depends on the sign-in method: `LIZARD_SSO_SESSION_TTL_DAYS` (default 1) and `LIZARD_PASSWORD_SESSION_TTL_DAYS` (default 30), both positive whole days with no upper bound. `createSession(userId, method)` stores `expires_at` in `sessions` and returns the matching cookie `maxAge`; `getSessionUser` deletes and rejects expired sessions.
- Flow (`app/api/auth/sso/{start,callback}`, `lib/auth/oidc.ts`): authorization code + PKCE, state and nonce in a 10-minute httpOnly cookie scoped to `/api/auth/sso`, which also pins the redirect URI. Discovery is cached. The ID token is verified once and discarded; the user then gets an ordinary Lizard session, so `permission.*` and route guards don't know about SSO.
- `lib/auth/sso.ts` finds the user by `user_identities`, else links by verified email (never to an account already linked from the same issuer), else creates one; a racing duplicate first sign-in reuses the winner. Redirect targets are resolved against a probe origin to reject `/\t/evil.com`-style paths.
- `lib/auth/sso-roles.ts` parses the `roles` claim and `syncTeams` overwrites memberships at every sign-in. `lib/auth/auth-mode.ts` rejects password and membership changes server-side where SSO owns them.

## Configuration

- Every tunable lives in `config/` and is read from `LIZARD_<CONSTANT_NAME>` through `config/env.ts`.
- `env.int` / `env.number` take `{ min, max }` and **throw at startup** with the variable name and the allowed range — never clamp or ignore.
- `env.url` reads every URL-valued setting. It resolves relative `file://` / `sqlite://` paths against the working directory, rejects raw `?`, `#` and invalid `%` escapes in path URLs, never puts the value in an error, and returns a cached `URL` that callers must copy before changing.
- `instrumentation.ts` validates settings and logs the resolved modes at boot.

## Deployment

- The Docker image (Node 26.14.0, `Dockerfile`) contains only the standalone build — no sources. Runtime paths go through `joinRuntimePath` / `resolveFromCwd` (`lib/resolve-path.ts`); a bare `path.join(runtimeDir, …)` makes Next's file tracer copy matching source files into the build.
- `.github/workflows/docker-publish.yml` publishes the image when a GitHub release is published (from the CLI or a UI draft), or by manual dispatch. A release tags `<version>`, `<major>.<minor>` and `latest`; a release marked as a pre-release tags only `<version>` and `beta`, so `latest` and `<major>.<minor>` stay on the last stable release.
- The local dev fleet (`npm run db:up`) and its seeder are described in README § Development and `seed/README.md`.
