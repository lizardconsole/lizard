# Lizard architecture

How Lizard works inside, for contributors and coding agents. What it does and how to configure it: [README.md](README.md). Rules that must not be broken: [AGENTS.md](AGENTS.md). Neither is repeated here.

## Principles

- **A fleet is one surface.** Reads may span connections and engines; **writes always target exactly one connection**. There are no cross-connection writes and no distributed transactions.
- **Zero config.** Everything comes from introspection. Overrides only refine.
- **Target databases are never changed** (index doctor Apply excepted). All Lizard state lives in the metadata store.
- **Model output is untrusted.** The database role and read-only execution are the security boundary, not the prompt.
- **Three stores:** the metadata DB is the source of truth, file storage holds uploads, and the cache is disposable (every value can be recomputed).
- **Stateless instances.** Anything instances must agree on (cache, invalidation, query permits, exports) goes through the cache store and bus. With Redis plus Postgres metadata, any number of instances can run.
- **Every path is bounded:** row limits, timeouts and concurrency caps. A slow item never blocks a fast one.

## Stack

| Concern | Choice |
| --- | --- |
| App | Next.js 16 (App Router), TypeScript, React 19, Node 26 |
| UI | Tailwind, shadcn/ui on Base UI, TanStack Table and Query, React Flow (diagrams), ECharts |
| Target databases | `pg`, `mysql2`, `mongodb`; DuckDB (`@duckdb/node-api`) for files and federation, embedded or a DuckDB server |
| Dynamic SQL | Kysely (identifiers are only known at runtime) |
| AI | AI SDK (`ai`): Anthropic, OpenAI, Google, DeepSeek, or any OpenAI-compatible gateway |
| Validation | zod 4 at every boundary |
| Metadata | Kysely over SQLite (`better-sqlite3`) or Postgres |
| Cache and bus | Keyv over SQLite or Redis; `ioredis` for pub/sub and leases |
| Files | `@minimajs/disk` (local directory or S3/MinIO) |
| Auth | scrypt passwords, DB-backed sessions, OIDC via `openid-client` |

**Pools.** Each connection has separate read and write pools. Pools, embedded DuckDBs and MongoDB clients live in a `PoolRegistry` (`app/api/database/pool/registry.ts`, an `LRUCache`):

- An unused entry closes after `LIZARD_POOL_IDLE_TTL`.
- DuckDB registries are capped at `LIZARD_DUCKDB_MAX_INSTANCES`, closing the least recently used first.
- `LIZARD_POOL_MIN_SIZE` sockets stay warm; extra sockets close after 30 s idle.
- `/api/health` reports the size of each registry.

## Repository layout

```
app/(app)/           signed-in UI: browse, explore, ai, dashboards, views, settings, audit, profile
app/login/           sign-in
app/api/             route handlers + the backend modules they use
  database/          engine layer: driver.ts (Dialect/Driver seam), registry.ts, pool/, postgres/, mysql/, mongo/, duckdb/
  ai/                agent, tools, prompts, provider, doctor, index doctor, chart/dashboard generation
lib/introspect/      catalog, heuristics, overrides, virtual FKs, relations, DBML
lib/guard/           guardSql, expression guard
lib/federation/      DuckDB runtime, target, server guard, literals
lib/metadata/        metadata store (Kysely), prefs, history
lib/cache/ bus/ storage/
lib/execute.ts       guarded single and batch execution
lib/query-cache.ts   fresh / stale / expired result cache
config/              every tunable (`LIZARD_<CONSTANT_NAME>`, via config/env.ts)
migrations/          metadata migrations, one file per table
seed/                local dev fleet (see seed/README.md)
tests/               unit, database, guard, integration, evals
```

A feature's files live in its route folder and move up only to the nearest shared parent.

## Engines

Every domain calls engines through `Dialect` / `Driver` (`app/api/database/driver.ts`), never into an engine folder.

- **Postgres and MySQL** share the relational path. The dialect supplies the differences: quoting, parameters, `LIKE`/`ILIKE`, casts, error codes, `RETURNING`, savepoints (`supportsSavepoints`, false for DuckDB).
- **A MySQL connection is one database.** Cross-database joins go through federation.
- **MongoDB:**
  - The catalog is inferred by sampling documents.
  - Browse and search use the native driver.
  - Every SQL path (AI, SQL mode, relationship checks, computed columns) goes through DuckDB's `mongo` extension.
- **Documents view** (all engines; the choice is stored in `user_table_prefs`):
  - Requested with `shape=documents` (`RowShape`, `app/api/data/types.ts`). It keeps `hiddenInGrid` columns and drops `hidden` ones.
  - MongoDB returns canonical Extended JSON (`promoteValues: false`), so numeric types and Long precision survive.
  - SQL engines parse only `json`-widget columns.
  - Rendered by `components/browse/document-tree.tsx`; EJSON decoding and redaction live in `bson-value.ts`.

### Schemas

- **Which connections have schemas.** `supportsSchemas(conn)` (`lib/connection-files.ts`) is true only for Postgres and for DuckDB Delta/Iceberg with the Hive layout. Postgres `public` is a real schema everywhere: catalog, API, URLs, metadata.
- **Schemaless connections** (MySQL, MongoDB, file connections, flat lakes):
  - `fetchCatalog` flattens them to one schema named `null`, and `listSchemaNames` returns `[]`.
  - Tables are addressed `connection.table` (`qualifiedName` drops `null` parts).
  - The database name is never used as a schema in stored data or API data.
- **The `null` / `''` split.** `null` everywhere except the metadata DB, which keeps `''` because schema is part of primary keys. Stores write `schema ?? ""` and read `|| null`.
- **Lookups.** `findSchemaIn` / `findTableIn` (`lib/introspect/catalog-index.ts`):
  - On a catalog with schemas, `null` means the default (`public`, or `main` for a Hive lake).
  - On a flat DuckDB catalog, `main` means `null`.
- **SQL.** `sqlSchema(conn, schema)` gives the name SQL needs: `public`, `main`, or the database name that DuckDB attaches MySQL/Mongo under (as in `USE conn.db`).
- **Requests and UI.** Requests omit `?schema=` for `null`, and routes read a missing value as `null`. The UI hides schema pickers when there is only one schema (`showSchemaPicker`) but still sends its name.

## Introspection and DBML

`lib/introspect/catalog.ts` builds one catalog per connection, cached (bounded by column count) and refreshed on demand. Per table it records:

- columns, keys, unique/check constraints, indexes, enums, comments and a row estimate;
- **`sizeBytes`**, which never takes locks:
  - Postgres: table + TOAST + index pages × `block_size` from `pg_class`, summed over `pg_inherits` partitions (never `pg_total_relation_size`);
  - MySQL: `data_length + index_length`;
  - MongoDB: `$collStats` storage + index size, summed over shards;
  - empty for views and never-analyzed Postgres tables;
- **`ttlSeconds`** from MongoDB's `expireAfterSeconds`.

The database total comes from `/api/catalog/[connection]/size`, bounded by `LIZARD_DATABASE_SIZE_TIMEOUT`, and is `null` on failure. MySQL foreign keys into other databases are skipped.

**Heuristics.** `lib/introspect/heuristics.ts` derives the UI:

- the display column;
- a widget per type: FK → reference picker, enum/check-IN → select, boolean → toggle, dates → pickers, JSON → editor, long text → textarea;
- readonly generated and timestamp columns;
- the `humanize` helpers.

**DBML** (`lib/introspect/dbml.ts`, through `@dbml/core`):

- **For the AI**, with `hints` (row estimates as notes). `getCatalog` runs every catalog through `withAnnotations` (`lib/introspect/descriptions.ts`), which puts the saved descriptions, labels, tags and option values into the notes and uses a chosen primary key when the table has no key.
  - When more than one readable connection is in scope (`isMultiConnectionDBML`), tables are written `"conn.schema"."table"`, like federated SQL.
  - Single-connection output is never prefixed.
- **Schema export** (`/api/connections/[connection]/dbml`, `connectionSchemaDBML`, the DDL page) has no hints and is never prefixed. It is meant to be handed to other AIs, so it reads the same `getCatalog` and renders through the same `connectionToDBML` as the AI schema, header included (connection name, description and tags as comments). The connection's virtual relationships become ordinary `Ref`s, and those that repeat a real FK are skipped. Their constants and join hints go into the source table's note.
- **Diagrams.** `/api/ai/dbml-graph` takes a list of DBML pieces (the AI streams several) and parses each with the library. Tables are merged by id and the version with the most columns wins. Refs to missing tables are dropped, and duplicate refs are merged. An unparsable piece is logged and skipped; only an all-invalid list is a 400. No regex or hand parsing.

## Overrides and relationships

**Overrides** are keyed by connection / schema / table / column: label, widget, hidden, readonly, order, help, display column, hidden tables. A schema may be a pattern (`org_*`) for multi-tenant databases. Label, widget and flag edits are gated by team role (`usePermission().canManage`), not by write access.

**The browse catalog.** The server applies overrides before the catalog leaves it (`lib/introspect/catalog-table.ts`). `/api/catalog/<connection>` returns `{ schema, tables, relations }` with only what browsing needs (`CatalogTable` / `CatalogColumn`, shared by server and client):

- Final values are plain fields: `widget`, `hidden`, `readonly`, `displayColumn`, effective `primaryKey`, `hasDefault`, computed columns, saved column order.
- `label` is the override or `null`; the client humanizes it.
- `options` keeps the stored shape `(string | { name, label })[]`, native enum/check values first. Read them with `optionValue` / `optionLabel`.
- Tables have no `schema` and no `foreignKeys`.

**Other reads:**

- Constraints, indexes, enum types, lengths, defaults and comments: `/api/catalog/<connection>/table?schema=&table=` (`loadTableDetail`, client `useTableDetail`, under the table's `schema-meta` key).
- Raw override rows, for editors only: `GET /api/overrides?connectionId=`.

**Virtual foreign keys** declare relationships the database lacks: across connections and engines, composite keys, value transforms, constants, and `$schema` templating for tenants. They are the **only** way the AI may join across connections.

**Relations.** The catalog's `relations` list (`lib/introspect/relations.ts`) holds every real and virtual relationship touching the schema, with patterns already expanded.

- Each end is `connectionId` / schema / table / columns. There are no connection names; `useTableMeta` resolves them for referenced connections only (`useConnectionNames`).
- The server never joins; the client fetches related rows.
- Record links, has-many, many-to-many, relationship lists, the graph and the column dialog all read this list.
- The editor reads raw definitions from `GET /api/virtual-fks?connectionId=`.
- Virtual FKs are only ever read per connection, never all at once.

## Data and CRUD

- **List:** server-side filter, sort and search, keyset-friendly paging, identifiers through Kysely references.
- **Read:** one record plus one level of related records, cross-connection ones included (a second query, merged).
- **Write:** forms from schema plus overrides, validated on both sides, in a transaction on the write pool. Constraint errors become readable messages.
- **Timezones:** the browser zone is validated (`lib/timezone.ts`) and set per session on Postgres, MySQL and DuckDB. UTC is the fallback, and MySQL gets `+00:00`, never `Z`.
- **Live updates:** every write publishes a row event (`publishRowEvent`), which clears suggestion caches and drives live updates. A page holds one SSE stream. It closes after the tab has been hidden for 30 s (`usePageVisible`) and reopens with a refetch, because browsers allow about six connections per host.

## Query execution and safety

User-facing model: README § Security model.

- **`guardSql`** (`lib/guard/guard.ts`) only rejects empty or multi-statement input and wraps the query as `SELECT * FROM (…) AS _lizard_q … LIMIT n`. It does **not** decide read-only.
- **Read-only is enforced below the guard:**
  - Postgres/MySQL: the read role, a read-only transaction and a statement timeout;
  - embedded DuckDB: databases attached `READ_ONLY`, with configuration and filesystem locked before model SQL;
  - DuckDB server: `assertAllowedOnServer`;
  - MongoDB: the read user's role.
- **`assertSafeFragment`** (`lib/guard/expr-guard.ts`) guards user SQL fragments in computed columns and filters.
- **Cancellation** destroys the connection (`postgres/cancel.ts`, `mysql/cancel.ts`).
- **Per-connection permits** (`LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION`) are shared across instances through Redis leases.
- **Audit:** every query and write is logged, buffered and batched.

## AI

The provider comes from `LIZARD_LLM_URL` (`app/api/ai/provider.ts`).

**The agent.** The model gets a name-only skeleton, never the whole schema. It calls tools (`app/api/ai/tools/`): `search_table_or_column`, `describe_table`, `get_relations`, `preview_data`, `test_relation`. It then calls a terminal tool (`submit_plan`, or a chart or dashboard plan) whose output is validated and run through the normal query path.

- Progress streams over SSE, and Stop aborts both the LLM call and the database work.
- Tool results are cached (`tools/tool-cache.ts`).
- Follow-ups: the browser sends its earlier turns (question, current plan, error) and the server turns them into messages, so edited SQL counts. No separate message history is stored.
- Ask AI's check of a plan runs the query in full when it compares text values, and that result is the answer; it isn't run again.
- An unreachable database or a timeout ends the request with the real error (`isDatabaseUnavailable`); only errors a new query could fix go back to the model.
- The AI scope and all plans use connection ids. Routes translate them to names for the model and back.

**Connection doctor** (`app/api/ai/doctor/`):

- The model proposes relationships and labels in batches; `lib/ai/relationship-verifier.ts` test-queries each one.
- Each batch has its own deadline, concurrency and pool.
- Each probe is capped by `LIZARD_LLM_DOCTOR_PROBE_TIMEOUT`. A timed-out probe is reported as unchecked, and its permit is released only when it settles.
- Descriptions are saved as the table override's `note` and the column override's `help`. `getCatalog` adds them to the table and column comments (`lib/introspect/descriptions.ts`), so every AI feature sees them. `getConnectionCatalog` stays raw.
- A new column override would replace the guessed `redacted` and `readonly` flags, so applying a description saves the guessed values with it.
- Applying findings writes to the metadata store only.

**Index doctor** (per dashboard):

- Panel SQL is batched to the model per connection.
- Each suggestion is re-checked against the live catalog (`lib/ai/index-coverage.ts`): covered indexes are dropped and overlapping ones merged.
- The output is one script; **Apply** runs it statement by statement on the write role.

**Dashboard generation** plans panels, runs every query, and sends failures back with the real error to be fixed.

## Charts and dashboards

- **A chart spec is declarative:** query, connections, chart type, fields. One-click charts pick a type from the result's shape.
- **Dashboards** are blocks (table, chart, pivot, kanban, gallery, details) with:
  - URL-backed variables and an optional date range;
  - tags;
  - versions, capped at 100 and restorable;
  - JSON import and export.
- **Pivot** reshapes the result in the browser (`lib/charts/pivot.ts`, capped at 50 columns) and runs no extra query.
- **Rows** are section headers `{ id, title, y }`.
  - A row owns the panels between its `y` and the next row's (`lib/dashboard-rows.ts`). Nothing lists panel ids, and collapsing only hides panels.
  - Rows start expanded. Collapsing is a per-viewer user pref (`dashboard.<dashboard id>.rows.collapsed`, keyed by row id), not part of the dashboard, and edit mode shows every row expanded.
- **Connections are ids everywhere.** `panels.connections`, `explore_views.connections`, version snapshots and `dashboards.variables` all store ids, and so do the client, the APIs and the picker. Names appear only in AI prompts and in export JSON (`/api/dashboards/[id]/export`). Import and `PUT …/export` accept an id or a name for each connection key, and saving rewrites variables to ids.

**Loading** — keep responses small. A dashboard can hold hundreds of panels with long SQL, so send SQL only where it's edited:

- `GET /api/dashboards/:id` returns the view (`lib/dashboard-view.ts`): layout, titles and chart settings, but no SQL, connections or option queries. `dependsOn` lists the variables each panel or filter uses. A panel's connections arrive with its result.
- `GET …/content` returns the full definition (`useDashboard.definition`), fetched only for edit mode and settings.
- `GET …/panels/:panel` returns one panel, for Copy panel.
- `GET …/versions` lists versions without their content; `GET …/versions/:versionId` returns one snapshot.
- All of these except the view need edit access, and so does export. Dashboard routes check access with `permission.dashboard(id, "view" | "edit" | "manage")`.

**Saving** — keep these properties:

- **One write per save.** Edit mode and import send everything to `saveDashboardContent` (one transaction). Creating a dashboard inserts its panels in the same transaction. The routes and the MCP tool share the checks in `app/api/dashboards/save.ts`.
- **MCP** (`app/api/mcp`; user-facing: README § MCP) is stateless and accepts only apps (`permission("app")`).
  - One tool, `dashboard`, takes an `action` and `params`. `anyParams` is the schema clients see; each action then checks its own strict schema.
  - `add-or-update-panel` updates a panel whose id is on the dashboard and adds it otherwise. `saveDashboardPanels` merges only those panels under the dashboard's lock, so parallel calls don't conflict, and `placePanel` positions new ones.
- **Live dashboards.** Saves publish on the bus and `GET /api/dashboards/:id/live` passes the events on, without reading the dashboard again. For each event it checks the viewer's access and which of the panels are locked for them. Nothing is sent on connect.
  - `savePanels` (MCP) publishes the panels it wrote, without SQL (`publishPanelEvent`); the browser merges them into its cached view.
  - Every other save publishes a bare `{ type: "dashboard" }` (`publishDashboardEvent`), and the browser refetches its view.
  - `useDashboardLive` never touches the definition, so an edit in progress stays as it is. The stream closes as soon as the tab is hidden or the page is left; the cached view is then marked stale, so coming back refetches it.
  - Each panel view has a `revision`, a hash of its query and connections. It's part of the result's cache key, so only panels whose query changed load again.
- **Every content change is a version.** `updateDashboard`, `saveDashboardContent`, `saveDashboardPanels` and restore snapshot the dashboard when its export changed. Owner, tag and audience changes add none.
- **Positions** are whole numbers in the 12-column grid (`panelPositionSchema`).
- **Drafts survive a reload.** Unsaved edits are mirrored to `localStorage` (`dashboard.drafts.<id>`). They are restored only if the saved dashboard hasn't changed since; otherwise they're dropped with a notice. Save and discard clear them.
- **Auto-picked values aren't edits.** A required select's automatic first pick never marks the dashboard as changed and is never saved as a default.

**Execution** — keep these properties:

- **Streamed batches.** The browser groups queries (`query-batch-loader.ts`) and the route streams one SSE event per panel. Never return a batch as one all-or-nothing body.
  - Saved panels go to `/api/dashboards/:id/panels/run` as `{ panels, variables }`. The server checks dashboard access, loads the saved SQL and fills in the variables (`withVariableValues` + `substituteVariables`), so viewers never send SQL.
  - Drafts and anything outside a dashboard post SQL to `/api/query/batch`, with a connection-access check.
  - Variable options use `/api/dashboards/:id/variables/:name/options` and send the values they reference, so options can depend on other variables. Changing a variable clears its dependents.
- **Templates** (`lib/template.ts`, the only `liquidjs` importer):
  - API: `template(content, data, dialect)`, `templateVariables`, and `TemplateVariableError`.
  - One engine per quoting style (Postgres/DuckDB, MySQL, MongoDB). Parsed templates are cached in an `lru-cache` keyed by dialect and text, because filters bind at parse time.
  - Liquid settings: `${ }` output; an empty in-memory `templates` map, so no file reads; `ownPropertyOnly`; strict variables and filters; `lenientIf`.
  - `[[ … ]]` is rewritten to `{% if … %}` over the variables it uses, skipping quoted strings and comments. A backslash is an ordinary character.
  - Output is unescaped, and lists join with `,`. The `quote` / `ident` filters call `lib/database/query.ts`, which compiles with Kysely's Postgres or MySQL compiler (it runs in the browser too) or uses `JSON.stringify` for MongoDB.
- **Missing variables.** `lib/dashboard-variables.ts` leaves empty variables out of the scope, so a bare use throws `MissingVariablesError` ("Select … first"). That is the only "required" analysis. `/panels/run`, the options route and AI validation catch it on the server. `/panels/run` marks the panel `waiting`, which the browser shows as a hint instead of an error. The browser checks only unsaved panels itself.
- **Panels run once per real input.**
  - Variables are read from the URL on the first render. The URL holds only values that differ from the defaults.
  - A saved panel's cache key holds its chart settings and only the variables its SQL references. It has no SQL, so saving, restoring and importing go through `useDashboard.invalidate` to drop old results.
  - A multi-select applies when it closes and has no "All" value; empty means everything, and the SQL decides what that does.
  - Saving rejects duplicate or built-in names (`datetime`, `q`, `empty`, `blank`, `nil`, `null`, `true`, `false`) and option queries that depend on themselves or form a cycle.
- **Shared work queue.** `runGuardedQueryBatch` (`lib/execute.ts`) runs up to the per-connection concurrency of workers. Each holds one read connection and pulls from a shared queue. Read pools must stay larger than the worker count.
- **Savepoints** (`<APP_SLUG>_batch_<n>`) isolate panels on Postgres and MySQL. DuckDB runs without them.
- **Cache** (`lib/query-cache.ts`): fresh for `cacheSeconds`, then stale for `LIZARD_QUERY_STALE_SECONDS`, served at once while one background refresh runs.
- **No duplicate cold runs.** Identical queries in a batch run once, other batches await a running one (`batchFlights`), and single queries use `SingleFlight`. If the shared run fails, each waiter runs its own query.

## Federation and DuckDB

A query spanning connections, or touching MongoDB, runs on DuckDB. Each connection the actor can read is `ATTACH`ed read-only with its read credentials (MongoDB through the `mongo` extension), and filters are pushed down. `@duckdb/node-api` is pinned to `2.0.0-r.1` because 2.0.1 shipped without `mongo`.

`LIZARD_DUCKDB_URL` is parsed by `lib/federation/duckdb-target.ts` and applied by `duckdb-runtime.ts`, which opens a `LocalSession` or a `ServerSession` (`lib/database/duckdb/`):

- `memory://`: embedded, private per query;
- `file:///dir`: embedded, spills to `temp_directory`;
- `http(s)://:<token>@host:port`: a DuckDB server over Quack.

**Server facts** (DuckDB 2.0, `tests/integration/duckdb-server.test.ts`):

- Only `quack:host:port` is a client URI; Lizard maps `http(s)://` to it.
- Local hosts default to HTTP and others to HTTPS. `DISABLE_SSL true` on `ATTACH` is the only override.
- After `CONNECT`, `INSTALL` and `ATTACH` are server-wide, visible to every session.
- Bound parameters aren't carried, so `readAll` uses `PREPARE` / `EXECUTE(<literals>)` / `DEALLOCATE` with `toDuckDBLiteral`.
- Client interrupts and disconnecting don't stop server work. `quack_cancel` does, so `DuckDBSession.bounded` sends it from a second client connection when its signal aborts or its timeout passes. Callers never cancel by hand.
- Every session sets `max_execution_time` to `LIZARD_FEDERATED_QUERY_TIMEOUT`, so a query also ends when Lizard is gone. The setting applies to that session only.
- There is no per-session sandbox, hence `assertAllowedOnServer`: it parses with `json_serialize_sql` and rejects other catalogs and file, environment and remote functions.

**How the server is used:**

- One shared client attaches the server as `lizard_server`. Each query opens a bounded session and `CONNECT`s.
- `ensureAttachedOnServer` is a per-connection, per-process singleton: `DETACH IF EXISTS` + `ATTACH` (+ `INSTALL`/`LOAD`) on first use. A changed connection queues its old name for detaching.
- Disposing `DuckDBSession.bounded` waits for in-flight work, because closing mid-query crashes natively.
- `MongoDuckdbClient` uses the server when one is configured, otherwise `mongo/duckdb-pool.ts`.
- Queries that touch a file connection stay embedded, because the file cache is on Lizard's disk.

## File connections

A connection can be a file or lake (engine `duckdb`). Uploads need `LIZARD_STORAGE_URL`; types are in `lib/connection-files.ts`. File connections are read-only.

**Uploads:**

- Stored as `<ext>/<uuidv7>.<ext>`. **Replace file** deletes the old file once nothing references it.
- The CSV/TSV/XLSX header choice is stored in `options` and always passed to DuckDB, never auto-detected.
- One table per file, and one per XLSX sheet. XLSX loads as `VARCHAR`, and a column's widget drives a cast (`duckdb/file/widget-casts.ts`).
- The file is built once into a read-only `.duckdb` keyed by connection + file + widget signature (`duckdb/file/cache.ts`). With Redis it is shared up to `LIZARD_FILE_CACHE_SHARE_MAX_BYTES`.
- The leased instance (`duckdb/pool.ts`) retires when the connection or its overrides change.

**Storage:**

- Settings are applied per connection in `prepareStorage` (`duckdb/storage/helpers.ts`), never as instance config, so local and server instances work alike.
- Azure uses the curl transport (`azure_transport_option_type`), set right after `LOAD azure`, because the default transport fails TLS on slim images.

**Locations** (URL is `<format>://<storage>/<path>`):

- `joinLocation` (`lib/data-storage/location-rules.ts`) joins location and path with exactly one `/`. Both are saved as typed.
- A cloud location is also the secret's `SCOPE`. It may be a bare scheme (`s3://`); then the path must name the bucket. `abfss://` always needs its container.
- A local location is a `file://` URL (relative to `LIZARD_DATA_ROOT`, or absolute). It is saved as the resolved absolute path, and every joined path is refused if it leaves the data root.
- Test connection (`canTestLocation`) needs one listable folder.

**Lakes** (`delta://`, `iceberg://`, `duckdb/storage/tables.ts`):

- Tables are found by globbing for the log folder. The `layout` option:
  - `flat` (default): direct children, schemaless;
  - `recursive`: all subfolders, the path joined by `_`, schemaless;
  - `hive`: parent folders become schemas.
- Discovery is cached per connection and layout for `LIZARD_LAKE_TABLES_CACHE_TTL_SECONDS`; an empty result is never cached.
- Nested tables are skipped, shallower tables win name clashes, and `$` / `_$` folders are ignored.
- **Delta:** each table is attached as a hidden catalog (`… AS <conn>__<table> (TYPE delta, PIN_SNAPSHOT)`) behind a view. The instance signature includes a `LIZARD_LAKE_SNAPSHOT_TTL_SECONDS` bucket, so new commits appear after a rebuild; federated queries attach fresh. A table whose view fails is detached again.
- **Iceberg:** views over `iceberg_scan`.
- Which formats attach and pin is set per format in `lib/storage-formats.ts`.
- **Refresh tables** (`POST /api/settings/connections/:id/refresh`) drops the discovery cache, retires this instance's DuckDB and invalidates the catalog.

## Cache and shared state

`lib/cache/` is the only cache API.

- **`cache`:** Keyv, namespace `APP_SLUG`. Failures are logged and degrade to a miss.
- **`cached(key, fn, { ttl })`**, plus `.revalidate` / `.invalidate`. `ttl` is in milliseconds and may depend on the value. A key is an array of any data, turned into text by TanStack's `hashKey`; order matters. Pass large parts (prompts, column comments) through `sha256`.
- **`cacheNamespace(name)`:** O(1) clear through an epoch in the key.
- **Invalidation is part of the write path:**
  - `invalidateCatalog` on connection edit or refresh, which also bumps a generation so in-flight introspection can't write back stale data;
  - suggestion namespaces on row writes;
  - connection status on save and delete.
- **Bus** (`lib/bus`): an `EventTarget` fanned out over Redis pub/sub. It carries row events, invalidation and `connection-change` (listeners close pools and drop catalogs).
- **Metadata memo caches.** With Postgres metadata, `memo` (`lib/metadata/cache.ts`) stays coherent through `LISTEN`/`NOTIFY`, and entries expire after the metadata cache TTL anyway.
- **Per-user client cache** (`request.cache`, `/api/cache`, capped by `LIZARD_CLIENT_CACHE_MAX_BYTES`) replaces `localStorage` for state that follows a user.

## Metadata store

Chosen by `LIZARD_METADATA_URL`. All access goes through Kysely (`lib/metadata/db.ts`), so one set of queries serves SQLite and Postgres.

**Scale rules:**

- No query reads a whole table without a `WHERE`. Lists are paged (`listConnectionsPage`, ordered by `created_at, id`) or scoped to a user or connection.
- Preference APIs (`lib/metadata/prefs.ts`) are plural: `getUserPrefs<[A, B]>` returns `undefined` for missing values, and `setUser*Prefs` take entries and write them with one multi-row upsert.

**Batched writes.** Preference and history writes go through `BatchedTransaction` (`lib/metadata/transaction.ts`):

- One commit per interval (`LIZARD_PREFS_FLUSH_INTERVAL` / `LIZARD_HISTORY_FLUSH_INTERVAL`) or batch size, with each write in its own savepoint.
- Preference callers await the commit; `history.save` doesn't.
- History reads, backup, deletion, cleanup and shutdown flush first.

Audit rows go through `BatchWriter` (`lib/batch-writer.ts`) instead: nobody waits for them, one batch is written at a time, and a failed batch is logged and dropped. The write leaves the caller's transaction (`transaction.escape`) so a rollback there can't drop audit rows.

**Shutdown.** `lib/shutdown.ts` handles SIGTERM and SIGINT: it stops accepting requests, gives running ones 5 seconds, then runs the `onShutdown` handlers for up to 3 seconds and exits. The Docker image sets `NEXT_MANUAL_SIG_HANDLE`; without it (`npm start`) Next.js handles the same signals and may exit first.

**Migrations.** One `<Date.now()>_<table>.ts` per table, listed in `migrations/list.ts`. They run at startup, under an advisory lock on Postgres. To retire a table, delete its migration file and keep its name in the list as `{ async up() {} }`. Kysely refuses to start when a migration it already ran is missing, and the old table stays in existing databases, unused.

**Tables:**

- **Connections:** `connections` (credentials encrypted with `lib/crypto.ts`; a file connection's `host` is its storage key), `connection_tags`.
- **Console:** `table_overrides`, `column_overrides`, `columns` (computed), `virtual_fks`, `saved_views`, `explore_views`, `record_comments`, `histories`.
- **Preferences:** `user_prefs`, `user_conn_prefs`, `user_table_prefs`, `user_column_prefs`.
- **Dashboards:** `dashboards`, `panels` (`title` and `connections` are the only copy; `chart_spec` holds query text, dialect and view), `dashboard_teams`, `dashboard_versions`, `dashboard_pins`, `dashboard_tags`, `tags`.
  - Audience: Private is `shared = 0` with no teams, Team is `shared = 0` with teams, Public is `shared = 1`.
- **Access:** `users`, `sessions`, `user_identities` (OIDC issuer + subject), `teams`, `team_members` (`reader | editor | manager`), `team_connections` (`read | write`), `team_labels`, `team_tags`.
  - Admin means membership of the `admin` team; there is no role column. SSO-only users have an empty `password_hash`.
- **Apps:** `apps` (owner and `role`), `app_connections`, `app_keys` (SHA-256 of the secret, its last four characters, expiry).
- **Audit:** `audit_log`.

## Auth and SSO

User-facing: README § Sign-in and single sign-on.

- **Mode.** `config/auth.ts` resolves it, and contradictory settings stop startup. `LIZARD_SSO_URL`'s secret is never logged.
- **Sessions** last `LIZARD_SSO_SESSION_TTL_DAYS` (default 1) or `LIZARD_PASSWORD_SESSION_TTL_DAYS` (default 30). `createSession(userId, method)` stores `expires_at`, and `getSessionUser` deletes expired sessions.
- **Flow** (`app/api/auth/sso/{start,callback}`, `lib/auth/oidc.ts`):
  - Authorization code + PKCE. State and nonce sit in a 10-minute httpOnly cookie scoped to `/api/auth/sso`, which also pins the redirect URI.
  - The ID token is verified once, then the user gets an ordinary session, so nothing else knows about SSO.
- **User matching** (`lib/auth/sso.ts`): match `user_identities`, else link by verified email (never to an account already linked from the same issuer), else create. A racing duplicate first sign-in reuses the winner. Redirect targets are checked against a probe origin.
- **Roles** (`lib/auth/sso-roles.ts`): `syncTeams` overwrites memberships from the `roles` claim at every sign-in. `lib/auth/auth-mode.ts` blocks password and membership changes that SSO owns.
- **Apps** (`lib/auth/apps.ts`; user-facing: README § Apps and API keys) call the same routes as people, with HTTP Basic auth.
  - `permission()` accepts an app or a session, `permission("session")` reads only the cookie, and `permission("app")` reads only the header. Routes that manage users, teams, connections or apps must use the session type.
  - A Basic header counts as an app only when its username is a UUID, so a proxy's own Basic auth still falls through to the cookie. An app header never falls back to the cookie.
  - An app signs in as its owner with `isAdmin: false` and `user.app` set. `getAppUser` narrows `user.app.connections` to what the owner can read now, and `appAllows` caps dashboard access at the app's role and never allows managing. Database writes are always refused.
  - The sign-in is remembered per request in a `WeakMap` keyed on Next's `headers()` object, so an app is looked up and counted against its request limit (`lib/auth/app-request-limit.ts`, Redis when configured) once per request.
  - People may run a shared dashboard's panels and filter options without access to their connections; apps may not (`lockedPanelIds`, `permission.dashboard.variables(user, "read", …)`).
  - When SSO manages the owner's teams, `hasRecentSignIn` checks `users.last_sign_in_at` (set by `createSession`; session rows are deleted at sign-out), because team changes at the provider only arrive at sign-in.
  - Audit rows carry the owner's id and, through `actorOf(user)`, the app's id (`audit_log.app_id`). Expired keys are refused at once and deleted 7 days later, when any app is opened.

## Configuration and deployment

- **Config.** Tunables live in `config/` and are read through `config/env.ts` (rules in AGENTS.md). `env.url` also rejects raw `?`, `#` and bad `%` escapes in path URLs and never echoes the value. `instrumentation.ts` validates settings and logs the modes at boot.
- **Docker image** (Node 26.15.1, `Dockerfile`): only the standalone build, no sources.
- **Releases.** `.github/workflows/docker-publish.yml` publishes on a GitHub release or manual dispatch.
  - A release tags `<version>`, `<major>.<minor>` and `latest`.
  - A pre-release tags only `<version>` and `beta`.
- **Dev fleet:** `npm run db:up`; see README § Development and `seed/README.md`.
