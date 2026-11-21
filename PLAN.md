# Lizard — Build Plan

> **One-line pitch:** Point Lizard at one or many Postgres connections and get an AI-native data console — auto-generated CRUD UI, natural-language querying, and one-click / prompt-driven charts — across every schema and database, including cross-database joins and charts, with zero manual admin-panel configuration.

> **Why multi-database is core, not a bonus:** most companies now run microservices, so their data is deliberately split across many databases and schemas (one per service). A tool that can only see one database at a time is useless to them. Lizard treats a fleet of Postgres databases as a single queryable surface — this is a primary design constraint, not a later phase.

This document is written to be handed to a strong coding model. It defines the concept, the architecture, the security model, and a phased implementation plan with concrete acceptance criteria. Build phases in order; each phase should be independently runnable and demoable.

---

## 1. Product thesis & positioning

**Thesis:** A Postgres schema already encodes ~80% of what an admin UI needs (tables, columns, types, foreign keys, constraints, enums, defaults, comments). Combine schema introspection across a *fleet* of databases with an LLM that has full multi-schema context, and you can generate the UI, answer natural-language data questions, and build charts that span services — without per-project admin-panel wiring.

**Microservices reality (drives the whole architecture):** teams split data across many Postgres databases/schemas, then need to answer questions that cross those boundaries ("orders per customer" where `orders` and `customers` live in different service databases). Answering that requires **query federation**, because Postgres cannot natively join across separate database instances (see §5.6). Lizard makes the fleet feel like one database for reads/analytics, while keeping writes scoped to the owning service DB.

**Positioning (this is the differentiator, lead with it):** *AI-native, zero-config data console.* Not "another admin panel." The competitors (Directus, NocoDB, Retool, Metabase, Supabase Studio) are config-first with AI bolted on. Lizard is AI-first, driven by the schema itself.

**In scope from the start:**
- **Multiple connections** (many Postgres databases / microservice DBs) managed side by side.
- **Multiple schemas** per connection (native cross-schema joins where they share a server).
- **Cross-database reads, joins, and charts** via a federation engine (§5.6).

**Non-goals (v1):**
- Not a low-code app builder (no drag-and-drop page composer).
- Not a BI warehouse tool (no ETL, no materialized-view pipelines).
- Not multi-database-*engine* at first — **Postgres only**. "Multi-database" here means many *Postgres* databases, not MySQL/SQLite. Abstract the introspection + federation layer so other engines can come later, but do not build for them yet. *(Lifted in **Phase 9** — MySQL then MongoDB behind a driver abstraction — and **Phase 10**, which adds uploaded files (CSV, XLSX, Parquet, …) as read-only DuckDB connections.)*
- No **cross-database writes / distributed transactions** in v1. Writes always target exactly one connection (the service that owns the row). Federation is read-only.

---

## 2. Competitive reality (so scope stays honest)

| Tool | Overlaps with | Where Lizard differs |
|------|---------------|----------------------|
| Directus / NocoDB | schema → CRUD UI | Lizard is AI-first & zero-config; no metadata setup required to start |
| Metabase / Grafana | charts & dashboards | Lizard charts are prompt-driven off live schema, no manual query builder needed |
| Supabase Studio | Postgres UI + AI SQL | Lizard works against *any* existing Postgres, not a hosted platform |
| Retool / Appsmith | internal tools | Lizard needs no app assembly; UI is derived, not built |

Implication for scope: **do not** try to beat Directus on breadth of field types or Retool on app-building. Win on "5 seconds from connection string to a usable AI console."

---

## 3. Recommended tech stack

Chosen for fast "vibecoding," type-safety, and runtime-dynamic schema (the schema is not known at build time, so compile-time ORMs like Drizzle are a poor fit for the query layer).

- **App framework:** Next.js (App Router) + TypeScript — single full-stack app, server actions / route handlers for the API.
- **UI:** Tailwind CSS + shadcn/ui (Radix primitives). TanStack Table for data grids, TanStack Query for client data fetching.
- **DB driver:** `pg` (node-postgres), one pool per connection.
- **Query builder:** **Kysely** — type-safe *and* supports fully dynamic queries at runtime (`sql` template + dynamic references). This is the right choice because table/column identifiers are only known at runtime. Use Kysely's introspection helpers plus custom `pg_catalog` queries.
- **Federation engine (cross-database joins/charts):** **DuckDB** embedded in the Node process (`@duckdb/node-api`), using its `postgres` extension to `ATTACH` multiple Postgres connections **read-only** and query across them in one SQL statement. This keeps federation inside Lizard's process and requires **no DDL on the user's databases** (unlike `postgres_fdw`). DuckDB pushes filters down to each Postgres. See §5.6 for alternatives (`postgres_fdw`, Trino) and dialect caveats.
- **AI:** Claude (Anthropic SDK, `@anthropic-ai/sdk`). Default model: **Claude Sonnet 5** for interactive text-to-SQL/chart specs (fast, cheap enough); allow config to Opus 4.8 for hard cases. Use **tool use / structured outputs** — the model returns a validated JSON object, never raw text you `eval`.
- **Charts:** **ECharts** (via `echarts-for-react`) or **Recharts**. Recommend ECharts for the Grafana-like breadth (time series, bar, pie, heatmap, big-number stat panels). Follow the `dataviz` design guidance when styling.
- **Validation:** Zod for all boundaries (API inputs, AI tool outputs, config).
- **Auth:** built in — scrypt password accounts and DB-backed session cookies, plus OpenID Connect single sign-on via `openid-client` (Phase 12). Access is team-based RBAC; admin = membership of the built-in `admin` team.
- **State/config store:** a Lizard-owned metadata database, reached through **Kysely** — SQLite (`better-sqlite3`) by default, or a dedicated Postgres database when `LIZARD_METADATA_URL=postgres://…` (required to run more than one instance). Holds connections, users, overrides, dashboards and the audit log, so Lizard never has to write DDL to the user's schema. **Keep it separate from every target database; never mutate a target DB's structure.**
- **Cache & shared state:** **Keyv** over one store picked by `LIZARD_CACHE_URL` — `sqlite://<path>` (`@keyv/sqlite`, default in the OS temp dir) for a single instance, or `redis://` / `rediss://` (`@keyv/redis`) to share it across instances. With Redis, **ioredis** also carries the event bus (pub/sub), per-connection query permits (Lua leases) and export-stream claims. Cache data is disposable: losing it must never lose user state.
- **File storage:** `@minimajs/disk` behind `LIZARD_STORAGE_URL` — `file://<dir>` (local) or `s3://<key>:<secret>@<host>/<bucket>` (S3 / MinIO, via `@minimajs/aws-s3`). Holds uploaded files for file connections (§5.7); nothing else.

---

## 4. Architecture overview

```
┌─────────────────────────────────────────────────────────────┐
│                        Browser (Next.js UI)                   │
│  Table browser · Record CRUD forms · AI query box · Charts    │
└───────────────▲───────────────────────────▲──────────────────┘
                │ TanStack Query             │
┌───────────────┴───────────────────────────┴──────────────────┐
│                     Next.js server (API layer)                 │
│  ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐  │
│  │ Introspect │ │  Data/CRUD │ │  AI (text- │ │  Charts    │  │
│  │  service   │ │  service   │ │  to-SQL)   │ │  service   │  │
│  └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └─────┬──────┘  │
│        │              │              │              │          │
│  ┌─────▼──────────────▼──────────────▼──────────────▼──────┐  │
│  │           SQL Guard (validate · read-only · limits)      │  │
│  └───────┬─────────────────────┬───────────────────────────┘  │
│          │ single-connection   │ cross-connection             │
│          │ (native)            ▼                               │
│          │            ┌──────────────────┐                     │
│          │            │ Federation engine │                    │
│          │            │ (DuckDB: ATTACH   │                    │
│          │            │  many PG, r/o)    │                     │
│          │            └────────┬─────────┘                     │
└──────────┼─────────────────────┼──────────────────────────────┘
           │            ┌────────┴────────┐
           ▼            ▼                 ▼            ▼
   ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌────────────────────┐
   │  Service DB  │ │  Service DB  │ │  Service DB  │ │ Lizard metadata    │
   │  A (orders)  │ │  B (users)   │ │  C (billing) │ │ store (overrides,  │
   │  r/o + write │ │  r/o + write │ │  r/o + write │ │ dashboards, audit) │
   └─────────────┘ └─────────────┘ └─────────────┘ └────────────────────┘
```

**Key principles:**
- Every query to any target DB — CRUD, AI, or charts — passes through a single **SQL Guard**. Nothing bypasses it.
- **Single-connection reads/writes** run natively on that connection's pool. **Cross-connection reads** are routed to the **federation engine** (DuckDB), which is always read-only.
- A **connection** = one microservice's Postgres database. The UI lets the user pick "which connection(s)" a view, query, or chart spans.
- **Three stores, three lifetimes:** the metadata DB is the source of truth (never lose it); file storage holds user uploads (durable); the cache (`LIZARD_CACHE_URL`) is disposable and may be wiped at any time — every cached value must be recomputable.
- **Stateless instances:** anything two instances must agree on (cache, invalidation events, query permits, export downloads) goes through the cache store / bus, so with Redis + a Postgres metadata DB any number of instances can sit behind a load balancer.

---

## 5. Core subsystems (design detail)

### 5.1 Introspection service
Builds a normalized in-memory **catalog** across **all registered connections** and **all their schemas** from `information_schema` + `pg_catalog`. Cache per connection; refresh on demand and on a TTL. The catalog is a three-level namespace: **connection → schema → table**. Every table reference the rest of the system uses is fully qualified as `connection.schema.table` so nothing is ambiguous across a fleet.

Multi-connection / multi-schema specifics:
- Enumerate all non-system schemas per connection (`information_schema`, `pg_catalog`, `pg_toast` excluded by default; allowlist configurable).
- Track FKs *within* a schema and *across schemas of the same connection* (native joinable). **Cross-connection relationships do not exist in the DB** — Lizard lets users declare **virtual foreign keys** (stored in the metadata store) to link, e.g., `orders.customer_id → users.customer.id`, which power cross-database reference pickers and inform the AI.
- Detect name collisions across connections and always disambiguate in the UI by connection label.

Capture per table:
- Columns: name, data type, nullable, default, is-generated, ordinal position.
- Primary key(s).
- Foreign keys: referencing column → referenced table/column (this drives relation UI).
- Unique constraints & check constraints.
- Enums (`pg_enum`) and columns using them.
- Comments (`pg_description`) — use as human labels/help text.
- Row estimate (`pg_class.reltuples`) — to decide pagination strategy.
- Views vs tables (views are read-only).

Derive **UI heuristics** from this model:
- Display column guess: first `text`/`varchar` non-PK column, or a column named `name`/`title`/`label`/`email`.
- FK columns → render as a searchable reference picker showing the referenced row's display column.
- Enum / check-constraint-with-IN → render as a select.
- `boolean` → toggle; `date/timestamp` → date picker; `json/jsonb` → code editor; `text` > N chars → textarea.
- Hide/readonly: generated columns, `created_at`/`updated_at` patterns become readonly.

### 5.2 Metadata / override layer
Raw heuristics are ~80% right; users need to correct the rest **without config being mandatory**. Store overrides in the Lizard metadata store, keyed by `connection`/`schema`/`table`/`column`:
- rename label, hide column, change widget, reorder fields, set which column is the "display" column, group columns into sections, mark a table hidden.
- **Virtual foreign keys** across connections/schemas (see §5.1) so microservice boundaries can be stitched into relations and cross-DB joins.
- These are *additive* — Lizard works with zero overrides; overrides only refine.

### 5.3 Data / CRUD service
- **List:** paginated (keyset pagination on PK for big tables; offset for small), filterable, sortable, with column selection. All identifiers passed through Kysely dynamic refs (never string-concatenated).
- **Read:** single record + related records (one level of FK expansion), including **cross-connection related records via virtual FKs** (fetched with a secondary query to the other connection, then merged — no join needed for a single record).
- **Create / Update / Delete:** built from schema + overrides; validate against constraints client- and server-side (Zod schemas generated from the schema model). **Writes always target exactly one connection** (the owning service) and go through that connection's **write DB role** in a transaction. No cross-connection/distributed writes in v1. Respect NOT NULL, types, FKs; surface DB constraint errors as friendly messages.
- **Optimistic concurrency:** use an `updated_at` or xmin check where available to avoid lost updates.

### 5.4 AI text-to-SQL service — **the security-critical path**
Flow:
1. User types a natural-language question, optionally scoped to specific connections (default: all registered connections the user may read).
2. Server sends Claude: the **compact multi-connection catalog** (fully-qualified `connection.schema.table`, columns, types, FKs, enums, and declared virtual FKs — token-budgeted; for large fleets, retrieve the relevant subset via embeddings/keyword match) + the question + strict instructions, **including whether the answer needs one connection or several**.
3. Claude returns a **structured tool-use response**: `{ target: "single" | "federated", connections: [...], sql: string, dialect: "postgres" | "duckdb", explanation, params }` — SELECT only.
4. **Router picks the executor:** `single` → that connection's read-only pool (native Postgres). `federated` → the **federation engine** (DuckDB, §5.6) which `ATTACH`es the named connections and runs DuckDB-dialect SQL.
5. **SQL Guard validates** (see §6) against the chosen dialect — parse, assert single statement, assert read-only, inject `LIMIT`, enforce timeout, run on the **read-only role / read-only attachments**.
6. Execute, return rows + the SQL + explanation + which connections it touched (always show the user the SQL and the databases involved — transparency and trust).
7. Offer "turn this into a chart" and "save this query."

Design rules:
- Never execute model SQL without the guard. Never let the model's SQL reach a write-capable connection. Federation attachments are always read-only.
- The model must emit **fully-qualified table names** so cross-connection intent is explicit and auditable.
- Always show the generated SQL and the connections touched (configurable: auto-run reads, but require confirm for anything the guard flags or anything spanning > N connections).
- Keep a conversation-scoped context so follow-ups ("now group by month") work.

### 5.5 Charts service (Grafana-inspired)
Two entry points:
1. **One-click:** from any query result grid, a "Visualize" button. Lizard inspects result columns (types, cardinality) and suggests chart types (time series if a timestamp + numeric; bar if categorical + numeric; single-stat if 1×1; etc.). User picks; renders with ECharts.
2. **Prompt-driven:** "chart revenue by month for 2025." Claude returns a **chart spec** (structured JSON: `{ target, connections, sql, dialect, chartType, xField, yField, series, agg }`), routed/guarded/executed exactly like text-to-SQL (§5.4), then rendered.
3. **Cross-database charts:** because the chart spec carries `target: "federated"` and a connection list, a single panel can join `orders` (service A) with `customers` (service B) and plot the result. This is the microservices headline feature — a chart that spans services with one prompt.

Dashboards: save chart specs as panels; a dashboard is a grid of saved panels, each of which may span different connections, with a shared time range / variables. Store in metadata store. Auto-refresh interval optional. Keep the chart spec **declarative and serializable** (including its connection set) so it survives reloads and can be edited by hand or by AI.

**Dashboard execution & caching (as built — keep these properties when changing it):**
- **One batch request per connection, streamed.** The browser groups a dashboard's panels by connection and sends each group to `POST /api/query/batch` (`app/(app)/dashboards/[id]/query-batch-loader.ts`). The route streams one SSE event per panel as its query finishes (`lib/sse.ts` → `request.sse.post`), so fast panels render immediately instead of waiting for the slowest one. Never return a batch as a single all-or-nothing JSON body.
- **Shared work queue per connection.** `runGuardedQueryBatch` (`lib/execute.ts`) is an async generator. Up to `LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION` (default 8) workers per connection each hold one read connection in a read-only transaction and pull the next query from a shared queue — no fixed round-robin lanes, so one slow query never strands others behind it. The read pool must stay larger than that worker count (MySQL and Postgres read pools are 12; write pools 5).
- **Fresh → stale → expired cache.** Results are cached in the shared Keyv store (`lib/query-cache.ts`, backed by `LIZARD_CACHE_URL`, so Redis shares it across instances). A result is fresh for the panel's `cacheSeconds`; after that it is still served instantly for `LIZARD_QUERY_STALE_SECONDS` (default 24h) while the query reruns in the background (at most one refresh per query at a time). Only a cold cache makes a viewer wait.
- **No duplicate cold runs.** Identical queries within one batch run once; a query already running for another batch is awaited rather than re-run (`batchFlights`), and the single-query path uses `SingleFlight`. If the shared run fails, the waiting batch runs the query itself instead of inheriting the error.
- **Every path stays behind the SQL Guard** (§6) — the cache and background refresh only ever run SQL that `guardSql` already accepted, on the read role.

### 5.6 Cross-database reads (the microservices enabler)
**The one constraint worth knowing up front:** Postgres can join across *schemas* on the same connection natively, but it **cannot** join across *separate databases*. So spanning microservice databases needs a small read-only **federation layer** that Lizard owns (an embedded engine that reads from each database and joins the results). Pick the specific engine at build time — the recommendation is DuckDB with its Postgres reader because it needs no changes to the user's databases, but that's an implementation detail.

What it enables as **features**:
- Query and chart across multiple service databases in one go.
- Always read-only — writes never cross a database boundary.
- Lizard shows which databases a query touched, for transparency.
- Guardrails so a cross-database query can't scan everything (row caps, a required limit, optional cached results for dashboards).

*(As built: the engine is embedded DuckDB by default; since Phase 11 it can be a remote DuckDB server via `LIZARD_DUCKDB_URL`.)*

### 5.7 File connections (DuckDB over uploaded files)
A connection can be a **file** instead of a database server: engine `duckdb`, offered as a third "File" tab in the add-connection dialog **only when `LIZARD_STORAGE_URL` is configured**.
- **Accepted types** (`lib/connection-files.ts`): `.csv`, `.tsv`, `.json`, `.jsonl`/`.ndjson`, `.parquet`, `.xlsx`, `.avro`. No upload size limit.
- **Upload & naming:** the file is stored as `<extension>/<uuidv7>.<extension>` in file storage (`app/api/settings/connections/file-connection.ts`); the connection label defaults to the original filename and its name to the snake_cased filename. A file connection saves without the host/port validation server connections need. **Replace file** swaps the stored file of an existing connection; the old file is deleted once no connection references it.
- **Header row:** for CSV, TSV and XLSX the add/edit form has a "First row contains column names" option (default on), stored in the connection's `options` as a query string (`filename=…&header=true|false`, `parseFileOptions`/`formatFileOptions` in `lib/connection-files.ts`) and passed to DuckDB as `header=` — never left to auto-detection, which fails for all-text sheets.
- **Tables:** one table per file, except **XLSX, where each sheet is a table**. Tables live in DuckDB's default schema `main` (`FILE_CONNECTION_SCHEMA`), so they're addressed as **`connection.table`** — `SELECT * FROM sales."Sheet 1"` in a federated join, or just `"Sheet 1"` on the connection itself — never with the file name in between. XLSX columns load as `VARCHAR` (`all_varchar=true`) unless a column widget says otherwise — the widget drives a cast (`app/api/database/duckdb/widget-casts.ts`), so setting a column to number/date changes its type.
- **Materialized cache:** the file is materialized once into a read-only `.duckdb` database keyed by connection + file + widget signature (`file-cache.ts`), so browsing doesn't re-parse a spreadsheet per request. Changing a widget changes the signature and rebuilds it. With Redis the built `.duckdb` is shared through the cache store so other instances download instead of rebuilding.
- **Execution:** a leased per-connection DuckDB instance (`app/api/database/duckdb/pool.ts`) is retired when the connection or its column overrides change. File connections are read-only: browse, AI, charts and dashboards work; CRUD writes don't.

### 5.8 Cache & shared state
`lib/cache/` is the only cache API. Use it instead of ad-hoc `Map`s for anything that must survive a request or be shared across instances.
- **`cache`** — the Keyv instance (namespace `lower(APP_NAME)`, i.e. keys `lizard::…` in Redis). It has an `error` listener: store failures are logged, never thrown into a request.
- **`cached(key, fn, { ttl })`**, **`cached.revalidate`**, **`cached.invalidate`** — read-through helper. `ttl` is seconds or a function of the value (e.g. connection status: 30s when healthy, 5s when failing, so failures aren't pinned). Keys are `genKey` parts (case-preserving); hash unbounded inputs with **`hashKey(...parts)`** (sha256 of the JSON). A cache read/write failure degrades to a miss.
- **`cacheNamespace(name)`** — a group of keys that can be cleared in O(1): keys are `ns:<name>:<epoch>:<key>` and `clear()` bumps the epoch, so old entries are simply never read again and expire on their TTL. All namespaces share the one store connection.
- **Invalidation is part of the write path, not a TTL afterthought:**
  - catalog / schema names / table names — cleared by `invalidateCatalog` (connection edits, refresh), which also bumps a per-connection generation so an introspection already in flight can't write a stale catalog back;
  - column suggest/tag values — a per-table namespace cleared by `publishRowEvent` on every insert/update/delete/bulk write;
  - connection status — revalidated on connection save, invalidated on delete.
- **Bus** (`lib/bus`): an `EventTarget` (`bus.dispatch(new CustomEvent(channel, { detail }))`) that fans out over Redis pub/sub when Redis is configured — used for live row events and cross-instance cache invalidation.
- **Permits** (`lib/cache/semaphore.ts`): per-connection query concurrency (`LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION`) enforced across instances with Redis leases; in-process otherwise.
- **Per-user client cache:** `request.cache.get/put/remove` (`/api/cache`, keys `client:<userId>:<key>`, capped by `LIZARD_CLIENT_CACHE_MAX_BYTES`) replaces `localStorage` for state that should follow the user across devices — e.g. AI conversation history. It is still a cache: no migrations of old formats, losing it is acceptable.
- **Query results** have their own layer on top of `cache` (`lib/query-cache.ts`): fresh → stale → expired with background refresh — see the dashboard notes in §5.5.

### 5.9 Index doctor (AI, per dashboard)
A **Doctor** tab in dashboard settings suggests indexes that would speed up the dashboard's panels.
- Panel SQL is grouped per connection and **batched** to the model (`LIZARD_LLM_INDEX_DOCTOR_BATCH_QUERIES`, `…_BATCH_CHARS`, `…_CONCURRENCY`), so dashboards with hundreds or thousands of panels stay within context and finish in parallel; progress streams over SSE.
- Every AI suggestion is then **re-checked deterministically** against the live catalog (`lib/ai/index-coverage.ts`): suggestions already covered by an existing index (same leading columns) are dropped, and redundant candidates are folded into the wider one. Only genuinely missing indexes are shown.
- Output is one SQL script (copyable). If the user has write access to the connection, **Apply** runs it through the write role, one statement at a time with per-index results — the only place Lizard issues DDL, and only on explicit user action.

---

## 6. Security model (do not skip — this is make-or-break)

The moment you let an LLM generate SQL against a live database, you own a serious attack surface. Requirements:

1. **Two DB roles per connection, least privilege.** Every registered connection provides two credentials:
   - `lizard_read`: `SELECT` only, on allowlisted schemas. Used for AI, charts, list/read, **and as the credential DuckDB attaches with for federation** (federation is read-only by construction).
   - `lizard_write`: scoped `INSERT/UPDATE/DELETE` for CRUD, used *only* by the CRUD service with parameterized queries, never by AI, never by federation.
   - Document the exact `GRANT`/`REVOKE` SQL in the README so users provision it per service DB. A connection may register with only a read role (read-only mode).
2. **SQL Guard** (every target-DB and federated query passes through it), **dialect-aware** (Postgres and DuckDB):
   - Parse SQL (`pgsql-parser` / libpg_query for Postgres; DuckDB parser/`EXPLAIN` for the DuckDB path) — reject anything that isn't a single `SELECT` for the AI/chart/federation paths.
   - Reject multiple statements, DDL, DML, `COPY`, `pg_sleep`, `pg_read_file`, `dblink`, `\!`, comments-based injection. On the DuckDB path additionally reject `ATTACH`/`INSTALL`/`LOAD`/file-system and `read_*`/`COPY` functions from model SQL — Lizard controls attachments, the model never issues them.
   - Enforce a hard `LIMIT` (e.g. 1000) if none present; enforce per-connection row caps before a federated join.
   - Set `statement_timeout` (e.g. 10s) and `idle_in_transaction_session_timeout` on Postgres connections; set the equivalent timeout on DuckDB.
   - Run AI SQL in a **read-only transaction** (`SET TRANSACTION READ ONLY`) as belt-and-suspenders; DuckDB attachments are `READ_ONLY`.
3. **Never string-concatenate identifiers** in the CRUD path — Kysely dynamic refs / parameterized values only.
4. **Prompt-injection awareness:** treat model output as untrusted data, validated by the guard — the guard, not the prompt, is the security boundary.
5. **Resource limits:** connection pool caps, per-request row/byte caps, query cost guard (optionally `EXPLAIN` and reject high-cost plans).
6. **Audit log** (metadata store): who ran what SQL, when, row counts. Essential for trust and debugging.
7. **Secrets:** connection strings and the Anthropic API key from env/secure store, never in the client bundle. All DB and AI calls are server-side only.
8. **RLS-friendly:** if the target DB uses Row-Level Security, run under a role that respects it; expose a "connect as" concept later for per-user data scoping.
9. **Per-connection access control:** which users may read/write which connections is enforced server-side; a federated query is only allowed to attach connections the actor may read, and the guard rejects specs naming connections outside that set.

---

## 7. Data model — Lizard metadata store

A separate database chosen by `LIZARD_METADATA_URL`: SQLite (`sqlite://path`, default `./data/lizard.sqlite`) for a single instance, or Postgres (`postgres://…`, optionally `?schema=<name>` to keep Lizard's tables out of `public` — pinned via `search_path`) for several instances sharing state. All access goes through Kysely (`lib/metadata/db.ts`), so one set of queries serves both; the few dialect differences (JSON aggregation, `ILIKE`, `VACUUM`) sit behind small helpers. The store API is async end to end, multi-statement writes run in transactions, and on Postgres the per-process caches stay coherent across instances via `LISTEN`/`NOTIFY`. The schema is owned by Kysely migrations (`migrations/`, one `<Date.now()>_<table>.ts` file per table, registered in `migrations/list.ts`) that run at startup on either backend. Tables:

- `connections` — id, name/label, engine (`postgres | mysql | mongo | duckdb`), host/db, read secret ref, write secret ref (nullable → read-only), allowlisted schemas, created_at. For a `duckdb` file connection, `host` holds the file's storage key (`<ext>/<uuid>.<ext>`).
- `virtual_fks` — id, from_connection, from_schema, from_table, from_column, to_connection, to_schema, to_table, to_column, label. (Stitches microservice boundaries; powers cross-DB reference pickers and informs the AI.)
- `table_overrides` — connection_id, schema, table, hidden, display_column, label, section_config (json).
- `column_overrides` — connection_id, schema, table, column, label, widget, hidden, readonly, order, help.
- `saved_queries` — id, name, nl_prompt, target (single/federated), connections (json array), sql, dialect, created_by, created_at.
- `dashboards` — id, name, layout (json).
- `panels` — id, dashboard_id, chart_spec (json, includes target + connections), position.
- `audit_log` — id, actor, action, sql, row_count, duration_ms, created_at.
- `users` — id, email, name, password_hash (`''` for SSO-only accounts), disabled. No role column: admin = membership of the `admin` team.
- `sessions` — token, user_id, expires_at.
- `teams` / `team_members` / `team_connections` — team name (system identifier) + label; member role `reader | editor | manager`; per-team connection grant `read | write`.
- `user_identities` — (issuer, subject) → user_id, linking an OIDC identity to a Lizard user.

**Never write to the target database's schema.** All Lizard state lives here.

---

## 8. Phased implementation plan

Each phase ends in a runnable, demoable state. Acceptance criteria are concrete — treat them as the definition of done.

### Phase 0 — Skeleton + connections (foundation)
- App scaffold + Lizard's own metadata store.
- **Connections manager:** add/remove multiple Postgres connections, each with its own credentials and allowed schemas. This is the entry point to everything.
- **Done when:** a user can register two or more Postgres databases and see each connect successfully.

### Phase 1 — Browse everything (read-only)
- Auto-generated, browsable view of every connection → schema → table.
- Paginated, sortable, filterable data grids.
- Foreign-key columns show the referenced row's readable label, not raw ids.
- **Done when:** several databases appear as one browsable tree with usable, readable tables — zero config.

### Phase 2 — Edit data (CRUD)
- Auto-generated create/edit forms with the right widget per column (dropdowns for foreign keys and enums, toggles, date pickers, etc.).
- Validation before save; friendly constraint errors.
- Writes always go to the one database that owns the row (safe write credentials, no cross-database writes). Read-only tables/views are respected.
- **Done when:** full create/edit/delete works on real tables including relations, with validation.

### Phase 3 — Polish the auto UI (overrides)
- Rename labels, hide columns, pick the display column, change a field's widget, reorder fields.
- **Virtual relationships:** let users link a column in one service DB to a record in another (since microservice DBs have no real foreign keys between them) — this powers cross-database reference pickers.
- Overrides only refine; the UI still works with none set.
- **Done when:** a user can tidy up any table's UI and link records across services, without touching the database.

### Phase 4 — Ask in plain language (the wedge) 🔒
- Type a question, get the answer as a table. The generated query is always shown for transparency.
- Works over one database *or across several at once*.
- Read-only and sandboxed — it can never write, drop, or run destructive queries (backed by an adversarial test suite).
- Save useful questions to reuse.
- **Done when:** "top 10 customers by orders last month" returns correct rows across the relevant databases, the query is visible, and the guard provably blocks anything harmful.

### Phase 5 — One-click & prompt charts
- "Visualize" button on any result → smart chart-type suggestion.
- Or describe the chart in words and get it.
- **Cross-database charts:** a single chart can combine data from multiple services.
- Common panel types: big-number stat, time series, bar, pie, table. (Follow the `dataviz` guidance for styling.)
- **Done when:** any result becomes a chart in one click, and "chart revenue by month" works — including across databases.

### Phase 6 — Dashboards
- Arrange saved charts into a grid; shared time range / filters; optional auto-refresh; shareable link.
- Panels may each pull from different databases.
- **Done when:** a user assembles a multi-panel, multi-database dashboard and it reloads intact.

### Phase 7 — Hardening & polish (pre-1.0)
- Login + basic roles (viewer/editor/admin), and per-connection access control.
- Rate limiting and clearer error surfaces.
- Docs: quickstart, the credential-setup recipe, security overview.
- One-command self-host (`docker compose up` with a demo database).
- **Done when:** someone can spin it up, connect their databases, and safely use every feature.

### Status (as built)

Phases 0–7 are implemented: multi-connection catalog introspection; browse (grid with
server-side sort/filter/search, keyset-friendly pagination, column resize, per-user
column visibility); CRUD with schema-derived widgets + reference pickers; the override
layer (labels, widgets, hidden/readonly, display column, sort order) with **multi-tenant
schema-pattern overrides** (`org_*`); **virtual FKs** (composite, value transforms,
constant predicates, `$schema` templating for tenant-local joins, cross-connection);
a dedicated per-table **customize page**; AI text-to-SQL + text-to-chart (single &
federated via DuckDB); charts + dashboards; auth with team-based access (reader/editor/manager
per team, per-team connection grants, admins = the `admin` team) and optional OIDC single sign-on
(Phase 12); audit log. UI is on shadcn (Base UI) with a next-themes light/dark system.

### Local dev fleet (`seed/`) — delivers Phase 7's "one-command self-host"

`npm run db:up` (`docker compose up -d --wait`) brings up a 6-container fleet —
Postgres ×3, MySQL ×2, MongoDB ×1 — and seeds it in one pass via a fully
self-contained subproject (`seed/`: its own `package.json`/`tsconfig.json`,
`pg`/`mysql2`/`mongodb`/`@faker-js/faker` as real dependencies isolated from
the main app's `package.json`). It registers connections/virtual FKs/a demo
dashboard directly into the metadata database named by `LIZARD_METADATA_URL`
(SQLite or Postgres, `seed/src/lib/metadata-db.ts`), **replicating, not
importing**, the app's own AES-256-GCM encryption (`lib/crypto.ts`) and
scrypt password hashing (`lib/auth/store.ts`) schemes — so it has zero
coupling to internal app refactors. It never creates tables: it waits for the
app's migrations to create the schema, then inserts.

Seeded by default: a custom cross-engine domain (`users_service`/
`orders_service` on Postgres, `support_service` on MySQL, `events_service`
on MongoDB) sharing a fixed 1..1000 customer-id range so the 3 virtual FKs
between them resolve to real joined data — plus **8 auto-generated
dashboards** (one overview per connection with a mix of `stat`/`donut`/
`pie`/`bar`/`line`/`area`/table panels, and one federated dashboard per
virtual FK) demonstrating single- and cross-engine queries end to end
(Postgres↔Postgres, Postgres↔MySQL, Postgres↔MongoDB — all routed through
the DuckDB federation engine per §5.6, table-qualified as
`<connection>.<database>.<table>` for the non-Postgres engines). Pagila/
Sakila (well-known public DVD-rental sample datasets, unrelated to the
domain above) are available opt-in via `SEED_PAGILA`/`SEED_SAKILA` env vars.
The seeded dashboards are owned by the `LIZARD_ADMIN_EMAIL` admin;
`LIZARD_ADMIN_PASSWORD`/`LIZARD_ADMIN_EMAIL` env vars also let a real
deployment bootstrap its own first admin at server startup
(`instrumentation.ts`) instead of going through `/setup`. See
`seed/README.md` for the full connection/credential table and the `SEED_*`
toggles.

Along the way, this surfaced and fixed two real bugs in already-built
features (unrelated to the fleet itself, found by actually using it):
- **Relationship graph:** a cross-connection ("external") node in the ER
  diagram rendered no connection handle, so React Flow silently failed to
  draw the edge to it — any virtual FK to a different connection was
  invisible in the graph view. Fixed in
  `components/browse/relationship-diagram.tsx`.
- **Timezone handling** (§5.3's session-timezone design): a legacy IANA zone
  alias (e.g. `Asia/Calcutta`, still what some OSes report) that `Intl`
  considers valid could crash a query with `invalid value for parameter
  "TimeZone"` if the target Postgres's own zoneinfo lacked the deprecated
  binary (Debian's `tzdata` package ships the text link table but not
  every legacy binary). Fixed with a 157-entry alias table generated from
  the live `tzdata.zi` backward-links (`lib/timezone.ts`), plus a UTC
  fallback if `SET` still fails for a zone the table doesn't cover
  (`app/api/database/postgres/pool.ts`).

### Phase 8 — Rich data console (no AI, no DBA tooling) 🎯

**Scope guardrail (explicit):** this phase makes the *auto-generated data console* deeper
— the Airtable/NocoDB experience, still zero-config and schema-derived. It is **not** a
SQL/DBA client: no index/vacuum/activity/EXPLAIN tooling, no functions/triggers browser,
no DDL against the target DB. And it is **not** AI — these are deterministic, schema-driven
features. Everything still obeys §6 (reads via `lizard_read`, writes via `lizard_write`
to exactly one connection, never DDL on the target; all new console state lives in the
Lizard metadata store).

**8.1 Rich type widgets** — extend the widget set beyond `text/number/toggle/date/
datetime/select/json/reference/readonly`, derived purely from `udtName`:
- **arrays** (`_int4`, `text[]`, …) → tag/chip editor; grid shows chips
- **ranges** (`int4range`, `tstzrange`, `daterange`) → two-ended editor
- **jsonb** → structured tree editor (already have a read-only `JsonView`; add editing) instead of a raw textarea
- **bytea** → upload / download / image thumbnail
- **network** (`inet`, `cidr`, `macaddr`) → validated inputs
- **interval**, **uuid** (+ generate button), **money/numeric(p,s)** (precision-aware)
- **enum / check-IN multi** (array-of-enum) → multi-select
- Extension-gated widgets light up only when the extension is present (`pg_extension`):
  **PostGIS** `geometry/geography` → map cell (Leaflet); **pgvector** `vector` → shown as a
  compact dimension summary (similarity *search* stays out of scope here — it edges toward AI).

**8.2 Editing productivity:**
- **Inline cell editing** in the grid (not only the drawer)
- **Bulk edit** (select rows → set one field) and **bulk delete** (row-selection checkboxes)
- **Duplicate row**
- **Inline check-constraint validation** — we already capture `checkConstraints`; validate
  client-side *before* the round-trip, surface friendly errors

**8.3 Saved views** (metadata store) — a named bundle of `{ filter, sort, visibleColumns,
viewType, groupBy }` per table, shareable, with a default. Purely Lizard-side; no target writes.

**8.4 View types** — alternate renderings of the same rows, auto-offered from the schema:
- **Table** (today)
- **Kanban** — group by any enum / check-IN / low-cardinality FK column; drag between
  columns = an `UPDATE` of that one field via the existing single-connection write path
- **Gallery / cards** — for tables with an image column or a display column
- **Calendar** — for tables with a `date`/`timestamp` column
- **Tree** — self-referencing FK (`parent_id`) → expandable hierarchy (recursive CTE)

**8.5 Relationships:**
- **M2M linked-records** — auto-detect a two-FK junction table and render it as a
  multi-select on both parent records (add/remove = insert/delete junction rows, one connection)
- Keep existing reverse-FK "has-many" cards on the record page

**8.6 Richer filters** — add operators on top of the existing `FilterSet`/combinator:
regex (`~*`), array contains/overlap (`@>`/`&&`), range overlap, `BETWEEN`, `IN (list)`,
`IS DISTINCT FROM`, jsonb containment (`@>`) / path (`->>`).

**8.7 Data movement:**
- **CSV / Excel export** honoring the current filter/sort/selection
- **CSV import** with column mapping, validated against types/constraints; `COPY`-backed for speed
  (still through `lizard_write`, one connection, in a transaction)

**8.8 Refresh (not LISTEN/NOTIFY):** real Postgres LISTEN/NOTIFY needs a trigger
calling `pg_notify(...)` on the target table — i.e. Lizard would have to write DDL
to someone's database, which directly contradicts §7 ("never write to the target
database's schema"). Decided against it. Instead, a Grafana-style **auto-refresh
interval** per view (off / 5s / 10s / 30s / 1m, **default off**) that just calls
the existing refetch on a timer — zero target-DB changes, works across every view
type (table/kanban/gallery/calendar), and is saved as part of a saved view.

**8.9 Metadata-only extras (zero target-DB access):**
- **Per-record comments / annotations** — Airtable-style, stored Lizard-side, works on any table
- **Record history** — surfaced from the existing audit path (who changed which row, when)

**Done when:** a user can pick a view type per table, edit inline and in bulk, use rich
widgets for every common Postgres type, save named views, import/export CSV, watch a live
grid, and comment on records — all with zero config and no DDL on their database.

### Phase 9 — Multi-engine support (MySQL, then MongoDB) 🧩

Until now "multi-database" meant many *Postgres* databases (§1 non-goals). Phase 9
lifts that: Lizard becomes multi-*engine*. This is two projects of very different
shape — do not conflate them.

- **MySQL is a driver-abstraction effort.** The relational model still holds; it is
  broad but mechanical. Every SQL fragment differs (backtick idents, `?` params,
  `LIKE`/`REGEXP`, no arrays, no `RETURNING`, `CAST()` not `::`, different
  `information_schema`, inline enums, different error codes) but the *shape* of
  introspect/list/CRUD/filter is shared with Postgres.
- **MongoDB is a second query paradigm.** No SQL, no schema, no fixed columns. The
  catalog must be inferred by sampling documents; the guard, executor, filters, and
  the entire text-to-SQL AI path stop being SQL. Federation with Mongo is weak
  (DuckDB has no first-class Mongo attach). Several Phase-8 features are partial.

**Locked decisions (drive the code):**
1. **One backend home.** All backend/domain code lives under `app/api/` (Next.js
   colocation — non-route modules under `app/api/` are never routed). No second
   top-level `api/` dir. `lib/` shrinks to a shared kernel (types, utils, zod,
   auth). Route handlers (`app/api/**/route.ts`) become thin HTTP adapters.
2. **Domain-primary, driver as a strategy axis.** The new home is
   `app/api/database/`: a `Dialect`/`Driver` interface (`driver.ts`), a shared
   relational base (`sql/`) that Postgres + MySQL extend via dialect hooks, and
   per-engine implementations under `dialect/` / `drivers/`. Mongo is a fully
   separate implementation, not an extension of the relational base. Cross-driver
   domains (guard, ai, federation, introspect, crud) call through the interface,
   never a driver folder directly.
3. **Schema stays internal & always-present.** The `connection → schema → table`
   namespace is preserved everywhere in the data model. Non-Postgres engines report
   a **synthetic schema** (MySQL: the database name; Mongo: `default`) so
   introspection/CRUD/AI stay uniform.
4. **Schema is optional sugar in the browse URL only.** `/browse/<connection>/<table>?schema=public`
   — the browse UI resolves an omitted schema (single-schema connection → that one;
   Postgres → `public`; otherwise 404 asking to disambiguate) and calls the API with
   the resolved schema. **The API path stays fully qualified** (`/api/data/[connection]/[schema]/[table]`) —
   sugar at the edge, precision in the core.
5. **MySQL connection = one database** (schema omitted in the UI). A MySQL server
   with several databases registers as several connections; an intra-server
   cross-database join therefore routes through federation. Accepted trade for a
   simpler URL/mental model.
6. **`engine` on every connection** (`postgres | mysql | mongo`, default `postgres`).
   Existing connections migrate to `postgres` transparently.

**Phasing (build in order, keep the build green at each step):**
- **9A — Extract the driver interface (no behavior change).** Add `engine` to the
  connection model. Stand up `app/api/database/` with the `Dialect`/`Driver`
  interface and the **Postgres** implementation that mirrors today's behavior. Move
  `lib/{db,introspect,guard,federation,ai,data,metadata}` into `app/api/` behind the
  interface incrementally (mechanical import churn; guard with the adversarial suite).
- **9B — MySQL, single-connection.** MySQL dialect + driver (introspect via its
  `information_schema`, backtick/`?`/`CAST`/`LIKE`/error-map, type→widget). Browse,
  CRUD, filters, single-DB AI. Ship without federation.
- **9C — MySQL federation.** DuckDB `mysql` extension → cross-engine PG↔MySQL
  joins/charts through the existing federation path.
- **9D — MongoDB, browse + CRUD only.** Sampling-based introspection, document grid,
  single-doc CRUD, a Mongo query language + its own read-only guard (block
  `$out`/`$merge`/`$function`/`$where`/cross-db `$lookup`). Federation and
  prompt-to-chart-across-Mongo are **out of scope** for Mongo v1.
- **9E — (stretch) Mongo in AI/federation**, to whatever degree DuckDB's Mongo
  story allows.

### Phase 10 — Files, shared cache & scale ⚡ *(as built)*

Turns Lizard from "works on one box" into something that holds up with big dashboards,
many instances and non-database data — without changing what a user configures.

- **10A — File connections.** `LIZARD_STORAGE_URL` (local or S3) + DuckDB over uploaded
  CSV/TSV/JSON/NDJSON/Parquet/XLSX/Avro files, XLSX sheets as tables, widget-driven
  column types, replace-file, materialized `.duckdb` cache shared across instances (§5.7).
- **10B — One cache layer.** The custom cache was replaced by Keyv (`LIZARD_CACHE_URL`:
  SQLite or Redis), an `EventTarget` bus over Redis pub/sub, Redis-backed per-connection
  permits and export claims, plus the `cached` / `hashKey` / `cacheNamespace` helpers and
  explicit invalidation rules (§5.8). Applied where it pays: catalog, schema and table
  names, connection status, column suggest/tags, AI tool previews (`preview-data`,
  `test-relation`), file-connection caches, per-user client state.
- **10C — Dashboards at scale.** Streaming batch results, shared per-connection work
  queues, read pools sized above the worker count, fresh/stale/expired panel cache with
  background refresh (`LIZARD_QUERY_STALE_SECONDS`), cross-batch dedup of cold queries,
  debounced dashboard search (§5.5).
- **10D — Index doctor.** AI index suggestions per dashboard, batched for 1000+ panel
  dashboards, deterministically re-checked against existing indexes, copy or apply (§5.9).
- **10E — Console polish.** Column settings dialog (label, widget, flags) reachable from
  the row-details page and the table-list menu, gated to managers
  (`usePermission().canManage`); widget lists sorted alphabetically with `auto` first;
  long enum values wrap instead of breaking the layout; the AI DBML diagram is parsed
  server-side (`/api/ai/dbml-graph`, body-capped) so `@dbml/core` stays out of the client
  bundle, and keeps the previous diagram while a new one loads.
- **10F — Deployment hygiene.** The Docker image ships only the standalone build — no
  source files (see the rule below); Docker builds cache `npm` and `.next/cache`.
  MySQL sessions get `+00:00`, never `Z`, for UTC (`toUtcOffset`).

**Rules this phase established (keep them):**
- **Runtime file paths go through `joinRuntimePath` / `resolveFromCwd`** (`lib/resolve-path.ts`),
  never a bare `path.join` with a runtime directory. Next's file tracer treats
  `path.join(someDir, "duckdb")` as a glob and copies every matching file — including
  `.ts` sources and `logo/` — into the standalone build. The helpers carry the
  `turbopackIgnore` marker.
- **No legacy migrations for disposable data.** Cache formats, client cache keys,
  `localStorage` leftovers and old URLs are not migrated; only the metadata DB gets
  migrations.
- **A slow panel must never block a fast one** — streaming and per-item results are part
  of the batch API contract.

**Done when:** a 24-panel dashboard over 5–8M-row MySQL tables shows its fast panels in
about a second and serves repeat views instantly; an XLSX upload is browsable and
chartable like any table; two instances behind a load balancer share cache, invalidation
and query limits through Redis; the Docker image contains no source code.

### Phase 11 — DuckDB engine target (`LIZARD_DUCKDB_URL`) 🦆 *(11A–11B as built)*

DuckDB 2.0 ships a server mode (the **Quack** protocol: `duckdb -serve` /
`CALL quack_serve(...)`, clients `ATTACH 'quack:host:port' (TOKEN …)` then `CONNECT`). One
setting decides where Lizard's DuckDB work runs, parsed with `env.url()` into a target
(`lib/federation/duckdb-target.ts`) and applied in `lib/federation/duckdb-runtime.ts`:

| `LIZARD_DUCKDB_URL` | Target | Effect |
| --- | --- | --- |
| `memory://` (default) | `memory` | Embedded, private in-memory DuckDB per query / per pooled connection — unchanged behaviour |
| `file:///dir` | `file` | Embedded, `temp_directory=dir` so large joins/sorts spill to disk |
| `http://:<token>@host:port` | `server` | Quack server, plain HTTP (`ATTACH … (TOKEN …, DISABLE_SSL true)`); token in the password slot, username ignored |
| `https://:<token>@host:port` | `server` | Quack server, TLS |

**Facts established against DuckDB v2.0.0** (scratch probes + `tests/integration/duckdb-server.test.ts`):
- Only `quack:host:port` is a valid client URI; `http://…` is read as a remote *file*.
  Lizard accepts `http(s)://` (a real URL) and maps it. Local hosts default to HTTP, any
  other host to HTTPS — `DISABLE_SSL true` on `ATTACH` is the only working override
  (`SSL false` / `USE_SSL false` are silently ignored).
- After `CONNECT`, `INSTALL`/`ATTACH` execute **on the server** and are **server-wide** —
  visible to every client session.
- **Driver-level bound parameters are not carried** over Quack (`$1`/`?` → "Values were not
  provided"). SQL-level `PREPARE name AS …` + `EXECUTE name(<literals>)` + `DEALLOCATE`
  **does** work (as separate calls — combined in one statement the `EXECUTE` result is lost).
- **Client interrupts don't stop server work** — a cancelled statement runs to completion.
- `SET SESSION` is per client session (timezone is inlined as a quoted literal).
- **No per-session sandbox:** `disabled_filesystems` "cannot be set locally" and
  `lock_configuration` "can only be set globally" — a shared server can't lock down one
  client's session.
- `json_serialize_sql(sql)` returns the parsed query: `BASE_TABLE` nodes carry
  `catalog_name` / `schema_name` (a two-part `x.t` puts `x` in `schema_name`, which DuckDB
  resolves as a database when one is attached), CTE references are one-part
  `BASE_TABLE`s, and calls appear as `FUNCTION` / `TABLE_FUNCTION` nodes.

**11A — as built:**
- `env.url(name, fallback?): URL` in `config/env.ts` — cached per variable + value
  (`env.url(X) === env.url(X)`), and a relative `file://` or `sqlite://` URL
  (`file://./data`, `sqlite://../x.sqlite`, `sqlite://data/x.sqlite` — Node parses the first
  segment as the host) resolves to an absolute `<scheme>:///…` against `process.cwd()` via
  `resolveFromCwd`. `file:./data` (no slashes) can't be supported: the URL parser itself
  turns it into `/data`. Path URLs (`file:`, `sqlite:`) must not contain a raw `?` or `#`
  (the parser would silently cut the path there — a different folder) or an invalid `%`
  escape: `env.url` throws asking for `%3F` / `%23` / `%25`. Spaces are fine. Invalid values throw with the variable name
  and the percent-encoding hint, never the value. `DUCKDB_URL`, `METADATA_URL`
  (default `sqlite://./data/lizard.sqlite`) and `CACHE_URL` are all read through it.
  Validation fails startup for an unknown scheme, missing port, missing/short token
  (< 4 chars), a path or any query parameter; `env.url` also rejects an invalid `%` escape
  in the username or password, so consumers can `decodeURIComponent` them safely. The URL
  is only ever shown redacted (`:***@`). `instrumentation.ts` validates and logs the mode at boot.
- `file://` applies to every embedded instance (federation, Mongo-via-SQL pool,
  file-connection pool) through `createLocalInstance()`.
- **Federation on a server:** one shared client instance attaches the server as
  `lizard_server` (re-attached automatically after a failure). Each query opens a bounded
  session (`openServerSession(target, signal)`: connect under the federation timeout and
  the caller's signal; a late connection is closed) and `CONNECT`s.
- **Attach once per process, fresh:** `ensureAttachedOnServer` is a per-connection
  `createSingleton` — the first use in a process runs `DETACH IF EXISTS` + `ATTACH`
  (`READ_ONLY` for Postgres/MySQL) plus that engine's `INSTALL`/`LOAD`; later queries skip
  all three; concurrent first uses share one attach. A restart, a second replica or a failed
  `CONNECT` (which resets the singleton) therefore re-attaches with current credentials
  instead of trusting what's on the server. `onConnectionChange` drops the entry and queues
  the old name in `staleNames`, detached on the next server connection (retried until it
  succeeds), so renames and password changes can't leave stale attachments.
- **Query guard (`lib/federation/duckdb-guard.ts`):** before running on the server,
  `assertAllowedOnServer` parses the wrapped SQL with `json_serialize_sql` and rejects any
  catalog — or two-part name matching another attached database — outside the query's
  connections, and any file/env/remote-access function (`read_*`, `parquet_*`, `glob`,
  `getenv`, `*_scan`, `*_query`, `*_execute`, `*_attach`, `query`, `query_table`,
  `duckdb_secrets`, …). This replaces the embedded lockdown, which can't exist per session.
- **Sessions close after their work:** `DuckDBSession.bounded(work, signal, message)` races
  work against the federation timeout and the caller's signal; disposal waits for the
  in-flight work before closing, because closing a DuckDB connection mid-query crashes
  natively. Remote queries always set a session timezone (UTC when none is given).
- **Parameters on a server:** `readAll(conn, sql, params, remote)` in `duckdb-runtime.ts`
  runs `PREPARE lz_<uuid> AS <sql>` → `EXECUTE lz_<uuid>(…)` → `DEALLOCATE`, with values
  rendered by `toDuckDBLiteral` (`lib/federation/duckdb-literal.ts`: `NULL`, numbers,
  bigints, booleans, escaped strings, `TIMESTAMPTZ` dates, lists; anything else is refused).
  Embedded instances keep native binding.
- **Stays embedded even in server mode:** only queries touching a file connection (cache
  is on Lizard's disk) — see 11C.

**11B — as built (Mongo SQL client on the server):**
- `MongoDuckdbClient` (what `getClient()` returns for MongoDB) always runs on the server
  when `LIZARD_DUCKDB_URL` is a server: it opens a server session (`openServerSession`),
  attaches through federation's shared `attachConnections(db, connections, remote)` —
  same attach-once singleton, same query guard (scoped to its own connection) — then
  `USE <conn>.<db>` and runs through `readAll` (parameters included). With `memory://` /
  `file://` it keeps the pooled, locked-down embedded instance (`mongo/duckdb-pool.ts`).
- Callers: AI `preview_data` / `test_relation`, the relationship verifier and
  computed-column validation. (Browsing and global search on
  MongoDB use the native driver, not this client.) SQL mode on a MongoDB connection in
  Explore/dashboards already went through federation in 11A.
- With `using` + async: always `return await` inside a `using` scope — returning the
  pending promise disposes the session mid-query (DuckDB surfaces it as `bad_weak_ptr`).

**Rules (keep them):**
- Never log or render `LIZARD_DUCKDB_URL` unredacted — use `DUCKDB_TARGET_LABEL` /
  `redactDuckDBUrl`.
- Read every URL-valued setting through `env.url` (metadata, cache, storage, DuckDB, AI
  base URLs) — never `process.env` + string slicing or a second `resolveFromCwd`. The
  returned `URL` is cached and shared: treat it as read-only and copy (`new URL(url)`)
  before changing `searchParams`, `password`, etc.
- With a server configured, use the server — no silent local fallback (file connections
  are the only exception, until 11C). Parameters go through `readAll`, never driver binding
  on a server session.
- Attachments on a server are shared state: name them after the connection, attach fresh
  once per process through `ensureAttachedOnServer`, detach on change — never per query,
  never `ATTACH IF NOT EXISTS` (it silently keeps stale credentials).
- Every query sent to a server goes through `assertAllowedOnServer` first; every server call
  goes through `DuckDBSession.bounded`.

**Next (not built):**
- **11C — File connections on the server.** Build the `.duckdb` cache locally as today,
  then copy its tables into a per-connection database on the server
  (`CREATE TABLE srv.<conn>.<t> AS SELECT …` over Quack), refreshed on re-upload/widget
  change and dropped on delete — so federation and previews over uploads also run remotely.
- **11D — Server-side time limits.** Because client cancellation doesn't reach the server,
  find and apply a server-side statement time limit before routing heavy workloads there.

**Done when (11A):** with `LIZARD_DUCKDB_URL=http://:<token>@localhost:9494` and
`duckdb -serve` running, a cross-database Explore query and dashboard panels return the
same results as embedded mode, `duckdb_databases()` on the server shows each connection
attached once, editing a connection detaches it, and an invalid URL stops startup with a
redacted message.

### Phase 12 — Single sign-on (OIDC) 🔑 *(as built)*

**Goal:** let a company sign in with its identity provider and drive team membership from it, with
everything controlled by environment variables.

- **Three modes** (`LIZARD_AUTH_MODE`, `config/auth.ts`): `password` (default), `sso` (inferred when
  `LIZARD_SSO_URL` is set — `/login` redirects straight to the provider), `hybrid` (password form + an
  SSO button). Contradictory combinations stop startup (`instrumentation.ts`).
- **One URL per provider:** `LIZARD_SSO_URL=https://CLIENT_ID:CLIENT_SECRET@<issuer>?name=&domain=&domain=&scope=`,
  parsed once; the secret is never logged. The redirect URI comes from `LIZARD_PUBLIC_URL` or the
  forwarded headers and is pinned in the flow cookie so start and callback always agree.
- **Flow** (`app/api/auth/sso/{start,callback}`, `lib/auth/oidc.ts`): authorization code + PKCE, state and
  nonce in a 10-minute httpOnly cookie scoped to `/api/auth/sso`; discovery cached with `once.cached`.
  The ID token is verified once and discarded — the user then gets an ordinary Lizard session, so
  `permission.*` and every route guard are unchanged.
- **Users stay local** (`lib/auth/sso.ts`): found by `user_identities (issuer, subject)`, else linked by
  email (only with `email_verified: true`, and never to an account already linked from the same
  issuer), else created without a password; a racing duplicate first sign-in reuses the winner.
  Redirect targets are resolved against a probe origin, so `/\t/evil.com`-style paths are rejected. Checks in order: email present and verified, allowed
  domain, at least one role matching an existing team, not disabled.
- **Roles from the provider** (`lib/auth/sso-roles.ts`): the ID token's `roles` claim — `admin`,
  or `<team>:<reader|editor|manager>`; anything else (no role, unknown role, unknown team) is ignored
  and logged, never defaulted. Fixed claim name, full overwrite at every
  sign-in (`syncTeams`): memberships not in the claim are deleted, admin included; when no role
  matches a team, an existing user loses every membership and their sessions. Connection grants
  stay in Lizard.
- **Enforcement** (`lib/auth/auth-mode.ts`): in `sso` mode password login, setup, user creation and
  password changes are rejected server-side, and team membership is read-only for everyone; in
  `hybrid` the same lock applies per SSO user. The UI mirrors it (read-only Members tab with the
  roles format, "SSO" badge in hybrid, password fields hidden).

**Open follow-ups:**
- Role sync is authoritative, so it can leave a team with no manager when the provider removes the
  last one; admins can still manage such a team. Revisit if non-admin team management matters
  under SSO.
- Deprovisioning: SSO sessions last the normal 30 days — consider a shorter SSO session lifetime and,
  later, SCIM 2.0 (Entra, Okta) for immediate deactivation.
- More than one provider at a time (e.g. Entra + Google), and Google, which sends no roles: needs
  either Lizard-managed membership for that provider or the Workspace Directory API.
- RP-initiated logout at the provider.

### Later / stretch
- SQLite behind the same driver abstraction (relational, easiest engine after MySQL).
- Embeddings-based schema retrieval for very large schemas.
- Saved AI "workflows," scheduled reports.
- Plugin system for custom widgets/panels.
- (Deliberately *out*: DBA/SQL-client tooling — index management/vacuum/activity/EXPLAIN,
  function & trigger browsers, DDL on the target DB. Kept out to stay a data *console*.
  The one exception is the index doctor (§5.9): it only suggests indexes for a dashboard's
  own panels, and runs `CREATE INDEX` solely when a user with write access clicks Apply.)

---

## 9. Repository structure (suggested)

All backend/domain code lives under `app/api/` (one backend home — Next.js
colocation means non-route `.ts` modules there are never routed). `lib/` is a
shared kernel only. Route handlers (`app/api/**/route.ts`) are thin HTTP adapters.

```
lizard/
├─ app/                    # Next.js App Router
│  ├─ browse/              # table browser + CRUD UI  (/browse/<conn>/<table>?schema=)
│  ├─ ai/                  # AI query console
│  ├─ dashboards/          # charts & dashboards
│  └─ api/                 # ── the backend home ──
│     ├─ **/route.ts       #    thin HTTP adapters (parse req → call domain → shape resp)
│     └─ database/         #    engine layer
│        ├─ driver.ts      #      Dialect + Driver interfaces (the seam)
│        ├─ registry.ts    #      engine → driver/dialect resolver
│        ├─ dialect/       #      postgres.ts, mysql.ts (relational SQL primitives)
│        ├─ sql/           #      shared relational introspect/list/CRUD (PG + MySQL)
│        ├─ drivers/       #      mongo.ts (document store — separate builder)
│        └─ duckdb/        #      file connections: pool, file tables, widget casts, .duckdb cache
├─ lib/                    # shared kernel: types, utils, zod, auth  (no engine logic)
│  ├─ cache/               #   Keyv store, cached/hashKey, namespaces, Redis client, permits
│  ├─ bus/                 #   EventTarget bus (Redis pub/sub when configured)
│  ├─ storage/             #   LIZARD_STORAGE_URL → local disk or S3
│  ├─ query-cache.ts       #   fresh/stale panel result cache
│  └─ resolve-path.ts      #   runtime path helpers (keep sources out of the build trace)
├─ config/                 # every tunable, env-driven (`LIZARD_<CONSTANT_NAME>`)
├─ components/             # shadcn/ui + shared UI
├─ migrations/             # Kysely metadata-store migrations (SQLite + Postgres), one file per table
├─ tests/
│  └─ guard/               # adversarial SQL-injection / prompt-injection suite
└─ docker-compose.yml
```

> During Phase 9A the current `lib/{db,introspect,guard,federation,ai,data,metadata}`
> modules migrate under `app/api/` incrementally; until a module has moved, treat its
> `lib/` location as the temporary home. New engine code is born under `app/api/database/`.

---

## 10. Success criteria for v1.0

1. **Zero-config start:** connection string → working browsable, editable UI in under a minute.
2. **AI that's trustworthy:** NL → correct SQL, always visible, provably sandboxed (adversarial test suite green).
3. **Charts without a query builder:** click-to-visualize and prompt-to-chart both work.
4. **Safe by construction:** two-role model + SQL Guard + audit log; no path lets AI write to the DB.
5. **Self-hostable in one command.**

---

*End of plan. Build phases in order; keep every phase demoable; never let the AI write to a database.*
