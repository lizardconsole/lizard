# 🦎 Lizard

**AI-native, zero-config data console for your Postgres, MySQL, and MongoDB fleet.**

Website and documentation: [lizardconsole.github.io](https://lizardconsole.github.io)

Point Lizard at one or many databases — mix engines freely — and get:

- **Auto-generated CRUD UI** — browse, filter, edit every table across every schema and database, derived entirely from schema introspection. Zero configuration. Every table shows its row estimate and on-disk size (sort by name, size or rows), the database total sits beside the schema count, and each table's keys, indexes and MongoDB TTLs are laid out on one page. Every table also has a **Documents** view, Compass-style: each row or document as a collapsible tree, or as JSON to copy. JSON columns (Postgres `json`/`jsonb`, MySQL `JSON`, or any column set to the JSON widget) open up as nested trees, the same way they appear on the record page. A text column set to the CSV widget (`590,619,875`) shows as tag chips in the grid, edits with a tag input, saves back as one comma-separated line, and appears as a list of strings in the Documents view. On MongoDB it shows the real BSON types (`ObjectId`, dates, `Int64`, `Decimal128`, UUIDs). Tables open in the Table view; whichever view you pick is remembered per table. Any connection's schema downloads as a [DBML](https://dbml.dbdiagram.io) file (connection page → ⋯ → **Export schema (DBML)**): tables, column types, defaults, keys, indexes, foreign keys and comments, with the virtual relationships you defined in Lizard included as ordinary foreign keys, ready for dbdiagram.io or any DBML tool.
- **Natural-language querying** — ask "top 10 customers by orders last month" and watch it work: an on-demand AI agent explores just the tables it needs (never a full schema dump), streams its progress live — which tables it's reading, the SQL it lands on — and can be stopped mid-run. The generated SQL is always shown and editable before/after it runs.
- **One-click & prompt-driven charts** — visualize any result (auto-picked from the result's own shape — time series, comparison, single value, or a plain table when nothing's chartable), or describe a chart in words. A single chart can join data living in different microservice databases.
- **Dashboards** — save charts as panels; each panel may pull from different databases. Panel edits are a draft until you hit Save, which writes everything at once or nothing at all. Every saved change, including settings, JSON imports and restores, snapshots a version (capped at 100 per dashboard) you can restore from later, so nothing is lost by accident.

Lizard treats a fleet of databases (the microservices reality) as a single queryable surface: reads and analytics can span databases — and engines — via an embedded read-only federation engine (DuckDB), while writes always target exactly one owning database. Postgres and MySQL are queried natively; MongoDB (no SQL dialect of its own) always goes through the federation engine, even for a single connection.

## Quickstart

1. **Create `.env` with an encryption key.** It encrypts stored database passwords at rest, it's the only required setting, and Lizard refuses to start without it. Set it to any random string, and keep it with your other secrets. Never change it: a new key can't decrypt passwords saved under the old one.

   ```bash
   LIZARD_ENCRYPTION_KEY=<any random string>
   ```

2. **Run it.** Next.js loads `.env` automatically.

   ```bash
   npm install
   npm run dev                         # → http://localhost:3111
   ```

Then add your own connection(s) in the UI (Settings → Connections) — Postgres, MySQL, and MongoDB are all supported side by side. The connection **name** doubles as the database alias in cross-database SQL (`users_service.public.customers`), so it must be a lowercase identifier. Lizard matches connection names exactly, case included: `Users_Service` doesn't find `users_service`.

AI is optional: everything except plain-English queries, prompt charts and the AI setup tools works without it. To turn it on, add an LLM URL to `.env` and restart (any provider or gateway works; see Configuration):

```bash
LIZARD_LLM_URL=https://:sk-ant-…@api.anthropic.com/v1?model=claude-sonnet-5
```

## Provisioning credentials on your own databases

Lizard wants **two roles per database, least privilege** (a connection may register with only a read role → read-only mode). For Postgres:

```sql
-- run as a superuser on each service database
CREATE ROLE lizard_read LOGIN PASSWORD '…';
CREATE ROLE lizard_write LOGIN PASSWORD '…';

GRANT USAGE ON SCHEMA public TO lizard_read, lizard_write;   -- repeat per schema
GRANT SELECT ON ALL TABLES IN SCHEMA public TO lizard_read;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lizard_write;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO lizard_write;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO lizard_read;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lizard_write;
```

MySQL follows the same shape — a read-only user for `lizard_read`, and (optionally) a read-write one for `lizard_write`; grant only what each needs.

### MongoDB: separate read and write users are required

MongoDB has **no read-only transaction or session mode** — unlike Postgres and MySQL, Lizard can't ask the server to refuse writes for one query. The only thing MongoDB enforces is the user's role, so for MongoDB the read user's role _is_ the read-only guarantee:

```js
// run in mongosh against the admin database (or wherever your users live)
db.createUser({ user: "lizard_read", pwd: "…", roles: [{ role: "read", db: "orders_service" }] });
db.createUser({ user: "lizard_write", pwd: "…", roles: [{ role: "readWrite", db: "orders_service" }] });
```

- Give `lizard_read` the built-in **`read`** role only — never `readWrite`, `dbOwner`, `root` or a custom role with write actions. Every AI, chart, query-console and browse query on a MongoDB connection runs as this user.
- Give `lizard_write` **`readWrite`** if you want to edit documents from Lizard; leave it out and tick **Read-only connection** otherwise.
- In the connection form, turn on separate read/write credentials. With a single username, that one user serves both reads and writes — so if it can write, nothing on the database side stops a query from writing.

Lizard **never issues DDL against your databases** and never stores anything in them — all Lizard state (connections, overrides, virtual relationships, saved queries, dashboards, audit log) lives in its own metadata database: a local SQLite file by default (`./data/lizard.sqlite`), or a Postgres database of your own when `LIZARD_METADATA_URL` points at one — the option to use when running more than one Lizard instance.

## How AI querying works

The model is never handed your whole schema. Instead it gets a cheap, name-only skeleton (every connection/schema/table, no columns) and a small set of tools it calls on demand:

- `search_table_or_column` — fuzzy-match table/column names and comments fleet-wide, for business language that doesn't literally match a table name. Takes multiple terms in one call.
- `describe_table` — full column detail (types, PK/FK/enum/nullable) for exactly one table.
- `get_relations` — real and virtual foreign keys touching one table, in either direction, so it can discover a related table it wasn't told about up front.

It settles the plan by calling a terminal `submit_plan` tool, which is validated and then executed through the same Guard/read-only-role path as everything else (see Security model). Every step streams to the UI live — which tables it's reading, the SQL it lands on, then the result — and a **Stop** button cancels the request end to end: it aborts the in-flight LLM call immediately and cancels the database connection it's running against, rather than just abandoning the wait.

By default, the AI only joins tables with a real foreign key or a declared virtual relationship (see below) — it won't guess a join from matching column names. If your schema doesn't have FK constraints declared, an opt-in **"Guess relations without a declared FK"** switch (remembered per connection) lets it infer a join from naming convention (`user_id` → `users`'s primary key) — but only within a single connection; a cross-database join always requires a declared virtual relationship, since there's no way to verify a guessed one across separate databases.

The **AI doctor** on a connection's settings page prepares a database for the AI in three separate steps: **Name tables** (labels and tags), **Describe** (what each table holds and what its unclear columns mean) and **Find relationships** (joins the schema never declared). You review every proposal, and nothing is saved until you apply it. The AI reads the saved descriptions with the schema, and you can edit them in a table's settings and column settings.

## Security model

The AI can _generate_ SQL but can never act outside the sandbox:

1. **Read-only role**: AI/chart/browse queries run on the `lizard_read` role. Writes (CRUD forms only) use `lizard_write` with parameterized queries — model SQL never reaches a write-capable connection.
2. **SQL Guard**: every AI/chart/federated query is parsed and validated — single `SELECT` only; multi-statements, DML/DDL, comments, `pg_sleep`, file/dblink/backend-control functions, sequence manipulation, row locking, `COPY`, and (on the federation path) `ATTACH`/`INSTALL`/file readers are all rejected. A hard `LIMIT` wrapper caps every result.
3. **Belt and suspenders**: guarded queries additionally run inside a read-only transaction with a statement timeout (30s for Postgres/MySQL, 45s for federated DuckDB queries — see `config/database.ts`). MongoDB has no read-only transaction, so there the read user's `read` role is what stops writes — see [MongoDB: separate read and write users are required](#mongodb-separate-read-and-write-users-are-required); federation attaches every database `READ_ONLY` and locks DuckDB's configuration + filesystem access before model SQL runs. Cancelling a running query (client Stop button, or the request simply disconnecting) destroys the underlying connection rather than waiting it out, so the database stops working on it immediately instead of just being abandoned client-side.
4. **Transparency**: the generated SQL and the set of databases touched are always shown in the UI, editable and re-runnable, and everything is recorded in the audit log.
5. **Credentials encrypted at rest**: the database passwords Lizard stores are encrypted with AES-256-GCM under `LIZARD_ENCRYPTION_KEY`, so the metadata file is useless on its own — see below.
6. **Adversarial test suite**: `npm test` runs 30+ injection/escape vectors against the guard (`tests/guard/`).

### Who sees which dashboards

Every dashboard is **Private**, **Team** or **Public**, set when you create it and changeable in its settings:

| Visibility     | Who sees it                                           | Who can edit it                                                | Who can delete it or change who sees it             |
| -------------- | ----------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------- |
| Private        | The owner and admins                                  | The owner and admins                                           | The owner and admins                                |
| Team (default) | Members of its teams, any role, plus owner and admins | The owner, admins, and editors or managers of any of its teams | The owner, admins, and managers of any of its teams |
| Public         | Everyone signed in                                    | The owner and admins                                           | The owner and admins                                |

Every save is recorded in the dashboard's History, with who saved it and when, and any version can be restored. If someone else saves while you're editing, your save is refused with their name, so it never silently overwrites their changes.

A new dashboard is shared with all of its creator's teams. You can only add teams you belong to; admins can pick any team. Everyone who can see a dashboard sees every panel, whatever connections they can read: panels run on the server from their saved query, and the browser only sends which panels to run and the current variable values. Anyone who can open a dashboard can put any value in its variables (through the URL too), so pass every variable through `| quote` or `| ident` as described below.

Panel queries (SQL or MongoDB) are [Liquid](https://liquidjs.com) templates with `${ }` in place of `{{ }}`:

- `${status | quote}` inserts a value as an escaped literal: `'O''Neil'` in SQL, `"O'Neil"` in MongoDB, and a comma list for a multi-select (`IN (${regions | quote})`). Numbers stay bare. This is the safe way to use a value: quotes inside it can't end the string.
- `${col | ident}` inserts a value as an escaped table or column name (`"order"` in Postgres and DuckDB, `` `order` `` in MySQL): `SELECT * FROM ${table | ident} ORDER BY ${col | ident}`.
- `${status}` with no filter inserts the value exactly as it is, unescaped. Writing `'${status}'` yourself is open to SQL injection: a value like `x' OR '1'='1` breaks out of the quotes. Use the bare form only for number variables (`LIMIT ${n}`) or values you trust.
- Build patterns before quoting: `ILIKE ${q | prepend: '%' | append: '%' | quote}`. Other Liquid filters work too: `${q | downcase | quote}`, `${name | default: 'all' | quote}`.
- `${_from}` and `${_to}` are the bounds of the dashboard's date range: `created_at BETWEEN ${_from} AND ${_to}`. They're real dates, like the variables below, so they need no quotes. The older `${datetime.from | quote}` and `${datetime.to | quote}` still work but are deprecated.
- **Date** and **Datetime** variables are real dates: `${day}` with no filter inserts a complete timestamp (`TIMESTAMP '2026-01-15T00:00:00'` in SQL, `ISODate("2026-01-15T00:00:00")` in MongoDB), so it needs no quotes. `${day | quote}` inserts it as a quoted string, and `${day | date: "%Y-%m-%d" | quote}` formats it first. With no time it's the start of the day. **Date range** and **Datetime range** variables have two of them: `created_at BETWEEN ${period.from} AND ${period.to}`.
- `start` and `end` move a date to the first or last second of its day: `created_at BETWEEN ${day | start} AND ${day | end}`. Unlike `DATE(created_at) = ${day}`, this can use an index on the column. Pass `'hour'`, `'day'`, `'week'` (from Monday), `'month'`, `'quarter'` or `'year'` for another unit, and a number to shift by that many units: `${day | start: 'month', -1}` is the start of last month. For columns that store fractions of a second, end before the next unit instead: `created_at >= ${day | start} AND created_at < ${day | start: 'day', 1}`. They only take dates; convert text first with `${text | timestamp | start}`.
- `[[ … ]]` drops a clause when any variable in it is empty, for example `[[ AND region IN (${regions | quote}) ]]`. `{% if region %} … {% endif %}` and other Liquid tags work too.
- To find `[[` and `]]`, Lizard skips quoted strings and treats a backslash as an ordinary character. A string with a backslash-escaped quote before or inside the block, such as MySQL's `'it\'s'` or MongoDB's `"say \"hi\""`, can hide the block; write that filter with `{% if %}` instead, or use a doubled quote (`'it''s'`).
- Every variable is optional, and an empty value always means "not set": clearing a filter is how you say "no filter", so every option in a static list needs a value. A panel that uses a variable outside `[[ … ]]` or `{% if %}` waits, showing "Select … first", until that variable has a value.
- An autocomplete's query gets the typed text as `${q}`. To show the label of a selected item that's past the query's `LIMIT` (from a shared link or a saved default), add a lookup on `${value}`, the selected value: `SELECT id AS value, title AS label FROM courses [[ WHERE title LIKE ${q | append: '%' | quote} ]] [[ WHERE id = ${value | quote} ]] ORDER BY title LIMIT 50`. Search sets only `q` and the lookup sets only `value`, so one `WHERE` applies at a time. Without `${value}`, the label is only found within the first `LIMIT` rows.
- The names `datetime`, `q`, `value`, `empty`, `blank`, `nil`, `null`, `true` and `false` are reserved.

Connection access still decides who can change a panel's query. Editing, deleting or restoring panels needs read access to every connection they use; those panels show no **Copy panel** or edit actions to anyone who can't read them. Duplicating a dashboard copies only the panels you can read, and replacing a dashboard from JSON is refused while it has panels you can't read.

Creating a dashboard needs the **editor** role on at least one team. Its settings page shows the owner and when it was created; admins can hand it to another active user there who is an admin or has the editor role on at least one team.

Deleting a user hands each of their team and public dashboards to an active manager of one of the dashboard's teams (the longest-standing account if there are several), or, if there's none, to the longest-standing active admin. It deletes everything of theirs that's private: dashboards, saved views and saved filters. Their shared saved views stay, without an owner, and only admins can change them. Their shared saved filters stay too: each goes to an active manager of one of the user's teams that has access to its connection (the longest-standing account if there are several). If there's no such manager, it's left without an owner and only admins can change it.

### Credential storage

Lizard has to be able to _replay_ your database passwords to open a connection, so unlike user passwords (hashed with scrypt, verify-only) they can't be one-way hashed. They're encrypted instead, with AES-256-GCM under a key derived from `LIZARD_ENCRYPTION_KEY`, and the server refuses to start without one.

Be clear about what that buys. It protects the **file escaping**: a backup, a volume snapshot, a copy of `data/` pulled for debugging, or anyone with read access to the disk but not the process environment. It does **not** protect against a compromised host or code execution inside Lizard — either can read the key or simply ask the app to decrypt. That's worth having anyway, because the blast radius of this one file is every database in your fleet.

Passwords never leave the API (they're stripped from every connection response) and never reach the query logs. A database using trust auth has no password to protect, and empty values are stored as-is rather than as ciphertext.

**Losing the key means every stored password must be re-entered** — keep it wherever the rest of your deployment secrets live. Connections saved before the key existed keep working and are encrypted the next time each is saved.

## Cross-database queries (how federation works)

Postgres can join across schemas natively but not across separate databases, and MySQL/MongoDB never share a server with anything else. For questions and charts that span connections (or involve MongoDB at all), Lizard spins up an embedded DuckDB, `ATTACH`es each involved database read-only with its `lizard_read` credentials (Postgres and MySQL natively, MongoDB via DuckDB's community `mongo` extension), runs one SQL statement across them (filters are pushed down), and returns the result. No `postgres_fdw`, no DDL, nothing installed on your databases. That DuckDB can also be a separate **DuckDB server** instead of the embedded one — see [DuckDB engine](#duckdb-engine).

Since microservice databases have no real foreign keys between them, you can declare **virtual relationships** (e.g. `orders.customer_id → users_service.public.customers.id`) in the table "Customize" panel. These power cross-database reference labels/pickers in the UI and are the only way the AI is allowed to join tables across connections (see How AI querying works).

## Configuration

Settings that take a path are written as URLs (`LIZARD_METADATA_URL`, `LIZARD_CACHE_URL`, `LIZARD_STORAGE_URL`, `LIZARD_DUCKDB_URL`): `sqlite:///abs/path` or `file:///abs/path` for an absolute path, `sqlite://./rel/path` or `file://./rel/path` relative to the working directory. Spaces in folder names are fine; `#`, `?` and `%` are not, because URLs give them a meaning — write them as `%23`, `%3F` and `%25` (`file:///data/team%231` is the folder `team#1`). Lizard refuses to start on an unencoded one rather than quietly using a different folder.

Names follow one pattern, so you can guess them:

- **Durations** are in milliseconds unless the name says otherwise: `LIZARD_STORAGE_TIMEOUT=120000` is two minutes, while settings in other units end in that unit (`_SECONDS`, `_DAYS`).
- **Limits** are written `<area>_MAX_<what>`: `LIZARD_RESULT_MAX_ROWS`, `LIZARD_PAGE_MAX_SIZE`. Defaults start with `DEFAULT_` (`LIZARD_DEFAULT_PAGE_SIZE`), and group sizes end in `_BATCH_SIZE`.
- **Switches** take `true`, `false`, `1` or `0`, and choices are lowercase (`LIZARD_LOG_LEVEL=debug`, not `DEBUG`).

Values are used exactly as written: only a setting that isn't there at all gets its default. Lizard checks numbers, switches, choices and lists at startup and refuses to start on one it can't use, naming the setting in the error: an empty value (`LIZARD_LOG_QUERIES=`), a space (`LIZARD_PAGE_MAX_SIZE= 100`, `LIZARD_FEATURES=import, export`), a number not written plainly (`05`, `1e3`), an out-of-range number, or an unknown or uppercase choice. To use a default, leave the setting out or comment it out, as `.env.example` does.

| Env var                             | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LIZARD_LLM_URL`                    | LLM endpoint for AI querying: `https://:<api-key>@<host>/<path>?model=<model>&provider=anthropic\|openai\|google\|deepseek&api=responses\|chat`. The path is used as written and `model` is always required. `provider` is detected on the official hosts (`api.anthropic.com/v1`, `api.openai.com/v1`, `generativelanguage.googleapis.com/v1beta`, `api.deepseek.com`); any other host (LiteLLM, Ollama, OpenRouter, …) needs it. `api` applies to `openai` only (default `responses`). AI is disabled while unset — see `.env.example` |
| `LIZARD_ENCRYPTION_KEY`             | **required** — encrypts stored database passwords at rest; any random string. Lizard refuses to start without it                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `LIZARD_METADATA_URL`               | metadata store: `postgres://…`, `sqlite://relative/path.sqlite` or `sqlite:///absolute/path.sqlite` (default SQLite at `./data/lizard.sqlite`)                                                                                                                                                                                                                                                                                                                                                                                           |
| `LIZARD_METADATA_CACHE_TTL_SECONDS` | how long each instance keeps metadata (connections, overrides, tags) in memory before re-reading it (default `3600`, at least `1`)                                                                                                                                                                                                                                                                                                                                                                                                       |
| `LIZARD_METADATA_POOL_MAX_SIZE`     | max Postgres connections for the metadata store (default `10`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `LIZARD_CACHE_URL`                  | cache store: `sqlite://./data/cache.sqlite` (SQLite, default temp dir / `./data`) or `redis://…` / `rediss://…` (enables cross-instance bus & distributed cache)                                                                                                                                                                                                                                                                                                                                                                         |
| `LIZARD_QUERY_STALE_SECONDS`        | how long an expired cached query result is still served (instantly, refreshed in the background) after its `cacheSeconds` (default `86400`, `0` = off)                                                                                                                                                                                                                                                                                                                                                                                   |
| `LIZARD_FILE_CACHE_SHARE_MAX_BYTES` | largest prepared file-connection copy shared between instances through Redis (default `268435456` = 256 MB); larger ones are built per instance                                                                                                                                                                                                                                                                                                                                                                                          |
| `LIZARD_STORAGE_URL`                | persistent file storage: `file://./data` (local directory) or `s3://<key>:<secret>@<host>/<bucket>` (Amazon S3 / MinIO for file uploads and DuckDB connections)                                                                                                                                                                                                                                                                                                                                                                          |
| `LIZARD_DATA_ROOT`                  | the folder local storages (Settings → Storage, `file://`) may point inside, as a `file://` URL; local storages are refused while unset                                                                                                                                                                                                                                                                                                                                                                                                   |
| `LIZARD_FEATURES`                   | comma-separated optional features, no spaces: `import`, `export`, `backup`, or `none` (default `import,export`); an unknown name stops startup. `backup` lets admins download and restore the whole metadata database, password hashes included                                                                                                                                                                                                                                                                                          |
| `LIZARD_DUCKDB_URL`                 | DuckDB engine: `memory://` (default, embedded), `file:///dir` (embedded, spills to disk) or `http(s)://:<token>@host:port` (DuckDB server, runs federated queries and MongoDB SQL) — see [DuckDB engine](#duckdb-engine)                                                                                                                                                                                                                                                                                                                 |
| `LIZARD_SCHEMA_META_STALE_TIME`     | how long the browser keeps a connection's schema before refetching (default `3600000`); column edits refresh it immediately                                                                                                                                                                                                                                                                                                                                                                                                              |
| `LIZARD_TABLE_SSR_TIMEOUT`          | longest the table page waits server-side for its schema before rendering without it (default `1500`)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `LIZARD_TABLE_SSR_MAX_COLUMNS`      | skip server-side schema loading for schemas with more columns than this (default `5000`)                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `LIZARD_DATABASE_SIZE_TIMEOUT`      | longest the browse page waits for a database's total size before showing it without one (default `5000`, minimum `100`)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `LIZARD_LLM_DOCTOR_PROBE_TIMEOUT`   | longest a single AI doctor relationship check may run before it's reported as unchecked (default `15000`, `1000`–`30000`)                                                                                                                                                                                                                                                                                                                                                                                                                |
| `LIZARD_AUTH_MODE`                  | `password` \| `sso` \| `hybrid` — how people sign in (default `password`, or `sso` when `LIZARD_SSO_URL` is set) — see [Sign-in and single sign-on](#sign-in-and-single-sign-on)                                                                                                                                                                                                                                                                                                                                                         |
| `LIZARD_SSO_URL`                    | OpenID Connect provider as `https://CLIENT_ID:CLIENT_SECRET@<issuer>?name=…&domain=…` — required for `sso` / `hybrid`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `LIZARD_PUBLIC_URL`                 | optional public URL used for the SSO redirect URI; defaults to the `X-Forwarded-*` / `Host` headers                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `LIZARD_COOKIE_SECURE`              | `true` marks the session cookie Secure (HTTPS only) — set it in production                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `LIZARD_SSO_SESSION_TTL_DAYS`       | how long an SSO sign-in stays valid, in days (default `1`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `LIZARD_PASSWORD_SESSION_TTL_DAYS`  | how long a password sign-in stays valid, in days (default `30`, for example `365` for a year)                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `LIZARD_APP_REQUESTS_PER_MINUTE`    | how many API requests each app can send per minute (default `300`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `LIZARD_ADMIN_PASSWORD`             | optional; at startup creates (or resets) the password admin `LIZARD_ADMIN_EMAIL` (lowercase, default `admin@lizard.local`) with this password — for bootstrapping or recovering `password` / `hybrid` installs                                                                                                                                                                                                                                                                                                                           |
| `LIZARD_LOG_LEVEL`                  | `fatal`\|`error`\|`warn`\|`info`\|`debug`\|`trace`\|`silent` (default `info`)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `LIZARD_LOG_QUERIES`                | log every SQL statement Lizard runs (needs `LIZARD_LOG_LEVEL=debug`+)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `LIZARD_LOG_QUERY_PARAMS`           | include bound parameter values in those logs (off by default — row data)                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `LIZARD_LOG_AI_CALLS`               | log every LLM call's full input/output — system prompt, tool calls/results, generated text (off by default, needs `LIZARD_LOG_LEVEL=debug`+)                                                                                                                                                                                                                                                                                                                                                                                             |
| `LIZARD_SLOW_QUERY_THRESHOLD`       | warn on any query slower than this (default `500`), always active                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `LIZARD_LOG_PRETTY`                 | human-readable log output instead of JSON lines (default on outside prod)                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `LIZARD_AUDIT_READ_RETENTION_DAYS`  | days to keep successful query entries in the audit log (default `30`, `0` = keep until the row cap evicts them)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `LIZARD_AUDIT_WRITE_RETENTION_DAYS` | days to keep writes and anything that errored (default `365`, `0` = never prune by age)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `LIZARD_AUDIT_MAX_ROWS`             | audit rows to keep before the oldest successful reads are removed (default `1000000`, `0` = no cap)                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `LIZARD_AUDIT_PRUNE_EVERY_N_WRITES` | how often pruning runs, in audit writes (default `500`, `0` = disable pruning)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### Tuning

The defaults suit most installs. Every one of these can be changed the same way.

**Queries and connections**

| Env var                                          | Default   | What it does                                                                                                                                                                             |
| ------------------------------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LIZARD_RESULT_MAX_ROWS`                         | `1000`    | most rows a read query returns                                                                                                                                                           |
| `LIZARD_QUERY_BATCH_MAX_SIZE`                    | `100`     | most queries in one batch request (a dashboard's panels are sent in batches)                                                                                                             |
| `LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION` | `8`       | queries run at once against one connection; the rest wait                                                                                                                                |
| `LIZARD_DATABASE_ACQUIRE_TIMEOUT`                | `7000`    | longest a query waits for a free database connection                                                                                                                                     |
| `LIZARD_DATABASE_CANCEL_TIMEOUT`                 | `2000`    | longest a cancel request to the database may take                                                                                                                                        |
| `LIZARD_POOL_IDLE_TTL`                           | `1800000` | a connection's pool (or DuckDB) is closed after going unused this long; Postgres, MySQL and MongoDB keep `LIZARD_POOL_MIN_SIZE` sockets open until then and close extras after 30 s idle |
| `LIZARD_POOL_MIN_SIZE`                           | `1`       | sockets each pool keeps open while idle, so the next query skips connecting                                                                                                              |
| `LIZARD_POOL_READ_MAX_SIZE`                      | `12`      | most read sockets one connection opens (per Lizard process); must exceed `LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION`                                                                |
| `LIZARD_POOL_WRITE_MAX_SIZE`                     | `5`       | most write sockets one connection opens (per Lizard process)                                                                                                                             |
| `LIZARD_DUCKDB_MEMORY_LIMIT`                     | `2GB`     | memory cap for each embedded DuckDB, in any size DuckDB accepts (`512MB`, `4G`, `2GiB`, `80%`)                                                                                           |
| `LIZARD_DUCKDB_THREADS`                          | `4`       | threads for each embedded DuckDB                                                                                                                                                         |
| `LIZARD_DUCKDB_MAX_INSTANCES`                    | `50`      | most file/storage DuckDBs (and, separately, MongoDB-SQL DuckDBs) kept open                                                                                                               |
| `LIZARD_POSTGRES_READ_STATEMENT_TIMEOUT`         | `30000`   | Postgres `statement_timeout` for reads                                                                                                                                                   |
| `LIZARD_POSTGRES_WRITE_STATEMENT_TIMEOUT`        | `15000`   | Postgres `statement_timeout` for writes                                                                                                                                                  |
| `LIZARD_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT`    | `15000`   | Postgres `idle_in_transaction_session_timeout`                                                                                                                                           |
| `LIZARD_POSTGRES_CONNECT_TIMEOUT`                | `8000`    | longest opening a Postgres connection may take                                                                                                                                           |
| `LIZARD_MYSQL_READ_MAX_EXECUTION_TIME`           | `30000`   | MySQL `max_execution_time` for reads                                                                                                                                                     |
| `LIZARD_MYSQL_WRITE_LOCK_WAIT_TIMEOUT_SECONDS`   | `15`      | MySQL `innodb_lock_wait_timeout` for writes                                                                                                                                              |
| `LIZARD_FEDERATED_QUERY_TIMEOUT`                 | `45000`   | longest a cross-connection (DuckDB) query may run                                                                                                                                        |
| `LIZARD_FEDERATED_QUERY_CONCURRENCY`             | `8`       | cross-connection queries run at once                                                                                                                                                     |
| `LIZARD_EXACT_COUNT_ROW_LIMIT`                   | `100000`  | tables estimated below this get an exact row count; bigger ones show the estimate                                                                                                        |
| `LIZARD_MONGO_COLLECTION_INTROSPECT_CONCURRENCY` | `6`       | MongoDB collections sampled at once when reading a database's shape                                                                                                                      |
| `LIZARD_MONGO_MAX_DISTINCT_CHILD_KEYS`           | `50`      | keys listed under one nested MongoDB field before the rest are left out                                                                                                                  |

**Schemas, storage and files**

| Env var                                 | Default   | What it does                                                                                                                     |
| --------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `LIZARD_CATALOG_CACHE_TTL`              | `300000`  | how long a connection's schema catalog is cached on the server                                                                   |
| `LIZARD_CATALOG_CACHE_MAX_COLUMNS`      | `400000`  | columns kept in the in-memory catalog cache, across all connections                                                              |
| `LIZARD_CATALOG_INTROSPECT_CONCURRENCY` | `8`       | connections read at once when building catalogs                                                                                  |
| `LIZARD_CATALOG_INTROSPECT_TIMEOUT`     | `20000`   | longest reading one connection's schema may take                                                                                 |
| `LIZARD_LAKE_TABLES_CACHE_TTL_SECONDS`  | `14400`   | how long a storage connection's discovered tables are cached (`60`–`2592000`); **Refresh** rebuilds                              |
| `LIZARD_LAKE_SNAPSHOT_TTL_SECONDS`      | `3600`    | how long browse keeps reading the same Delta table version before picking up new commits (`10`–`86400`); **Refresh** reloads now |
| `LIZARD_STORAGE_TIMEOUT`                | `120000`  | longest one storage operation (listing, download, test) may run (`1000`–`3600000`)                                               |
| `LIZARD_FILE_CACHE_BUILD_TIMEOUT`       | `1800000` | longest building a file connection's DuckDB copy may take                                                                        |

**Pages, pickers and the browser**

| Env var                                     | Default   | What it does                                                                  |
| ------------------------------------------- | --------- | ----------------------------------------------------------------------------- |
| `LIZARD_DEFAULT_PAGE_SIZE`                  | `48`      | rows or cards loaded per page in browse, kanban and the dashboard list        |
| `LIZARD_PAGE_MAX_SIZE`                      | `100`     | largest page a request may ask for                                            |
| `LIZARD_TAG_FILTER_MAX_TAGS`                | `20`      | most tags in one dashboard list filter                                        |
| `LIZARD_CONNECTION_PICKER_SELECT_THRESHOLD` | `12`      | up to this many connections the picker is a plain list; more add a search box |
| `LIZARD_SCHEMA_PICKER_SELECT_THRESHOLD`     | `12`      | the same for schemas                                                          |
| `LIZARD_SQL_COMPLETION_MAX_CONNECTIONS`     | `4`       | connections whose tables feed SQL autocomplete                                |
| `LIZARD_CLIENT_CACHE_MAX_BYTES`             | `5242880` | largest value the browser may save in the shared cache (at least `1024`)      |

**Dashboards**

| Env var                                         | Default | What it does                                                                          |
| ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------- |
| `LIZARD_DEFAULT_PANEL_WIDTH`                    | `6`     | width of a new panel, in grid columns (of 12)                                         |
| `LIZARD_DEFAULT_PANEL_HEIGHT`                   | `8`     | height of a new panel, in grid rows                                                   |
| `LIZARD_SAVED_RESULT_PANEL_WIDTH`               | `12`    | width of the panel when a query result is saved as a new dashboard                    |
| `LIZARD_SAVED_RESULT_PANEL_HEIGHT`              | `12`    | its height                                                                            |
| `LIZARD_DASHBOARD_MAX_PINNED`                   | `5`     | pinned dashboards shown in the sidebar                                                |
| `LIZARD_DEFAULT_PANEL_CACHE_SECONDS`            | `60`    | how long a panel's result is cached unless the panel says otherwise                   |
| `LIZARD_DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS` | `300`   | the same for a variable's options query                                               |
| `LIZARD_VARIABLE_OPTIONS_MAX_ROWS`              | `500`   | most options a variable's query returns (`1` up to `LIZARD_RESULT_MAX_ROWS`)          |
| `LIZARD_PANEL_REFRESH_MAX_JITTER`               | `5000`  | auto-refreshing panels are spread over up to this long so they don't all fire at once |

**Row history, preferences and audit writes**

| Env var                         | Default | What it does                                                       |
| ------------------------------- | ------- | ------------------------------------------------------------------ |
| `LIZARD_HISTORY_MAX_REVISIONS`  | `10`    | revisions kept per edited row (`0` turns row history off)          |
| `LIZARD_HISTORY_BATCH_SIZE`     | `500`   | history entries written per batch                                  |
| `LIZARD_HISTORY_FLUSH_INTERVAL` | `1000`  | longest a history entry waits before being written                 |
| `LIZARD_PREFS_BATCH_SIZE`       | `500`   | user preference changes written per batch                          |
| `LIZARD_PREFS_FLUSH_INTERVAL`   | `1000`  | longest a preference change waits before being written             |
| `LIZARD_AUDIT_BATCH_SIZE`       | `50`    | waiting audit entries that trigger a write (`1` = don't wait)      |
| `LIZARD_AUDIT_FLUSH_INTERVAL`   | `1000`  | longest an audit entry waits before being written                  |
| `LIZARD_AUDIT_VACUUM_THRESHOLD` | `0.2`   | share of the audit table a prune must free before it runs `VACUUM` |

**Exports and imports**

| Env var                                  | Default    | What it does                                                                 |
| ---------------------------------------- | ---------- | ---------------------------------------------------------------------------- |
| `LIZARD_EXPORT_BATCH_SIZE`               | `5000`     | rows read per batch while an export streams                                  |
| `LIZARD_EXPORT_STREAM_TOKEN_TTL_SECONDS` | `60`       | how long an export's single-use download link stays valid                    |
| `LIZARD_IMPORT_BATCH_SIZE`               | `1000`     | rows per insert batch (lowered automatically to stay under parameter limits) |
| `LIZARD_IMPORT_JSON_MAX_BYTES`           | `10485760` | largest `.json` array file accepted; bigger files must be NDJSON or CSV      |
| `LIZARD_IMPORT_MAX_ERRORS`               | `1000`     | an import stops after this many failed rows                                  |
| `LIZARD_IMPORT_MAX_ERROR_DETAILS`        | `100`      | failed rows reported in detail; the total is always reported                 |

**Time zones**

| Env var                                  | Default     | What it does                                                   |
| ---------------------------------------- | ----------- | -------------------------------------------------------------- |
| `LIZARD_DEFAULT_TIMEZONE`                | `UTC`       | time zone used until the browser reports its own               |
| `LIZARD_TIMEZONE_COOKIE`                 | `lizard_tz` | name of the cookie holding the browser's time zone (lowercase) |
| `LIZARD_TIMEZONE_COOKIE_MAX_AGE_SECONDS` | `31536000`  | how long that cookie lasts                                     |

**AI**

| Env var                                       | Default  | What it does                                                 |
| --------------------------------------------- | -------- | ------------------------------------------------------------ |
| `LIZARD_LLM_DEFAULT_TEMPERATURE`              | `0.3`    | model temperature unless a request sets one (`0`–`1`)        |
| `LIZARD_LLM_PROMPT_CACHE_TTL`                 | `1h`     | Anthropic prompt cache lifetime: `5m` or `1h`                |
| `LIZARD_LLM_MAX_EXPLORATION_STEPS`            | `8`      | tool calls the AI may make while answering one question      |
| `LIZARD_LLM_MAX_EXPLORATION_STEPS_CEILING`    | `40`     | the most a person may raise that to in AI settings           |
| `LIZARD_LLM_MAX_QUERY_RETRIES`                | `3`      | times the AI may fix and rerun a query that failed           |
| `LIZARD_LLM_MAX_SCOPE_CONNECTIONS`            | `50`     | most connections one AI question may use                     |
| `LIZARD_LLM_QUERY_HISTORY_MESSAGES`           | `24`     | earlier chat messages sent along with each question          |
| `LIZARD_LLM_SKELETON_CHAR_BUDGET`             | `60000`  | size of the schema summary sent to the model, in characters  |
| `LIZARD_LLM_SEARCH_DBML_CHAR_BUDGET`          | `6000`   | size of one table search result sent to the model            |
| `LIZARD_LLM_DASHBOARD_MAX_EXPLORATION_STEPS`  | `6`      | tool calls while planning a generated dashboard              |
| `LIZARD_LLM_DASHBOARD_OUTLINE_CHAR_BUDGET`    | `30000`  | size of the schema summary used to plan a dashboard          |
| `LIZARD_LLM_DASHBOARD_PANEL_CONCURRENCY`      | `3`      | panels generated at once                                     |
| `LIZARD_LLM_DASHBOARD_PANEL_STEPS_CEILING`    | `10`     | most tool calls per generated panel (at least `2`)           |
| `LIZARD_LLM_DASHBOARD_VALIDATION_CONCURRENCY` | `6`      | generated panels checked at once                             |
| `LIZARD_LLM_PANEL_FIX_MAX_STEPS`              | `4`      | tool calls while fixing a panel whose query failed           |
| `LIZARD_LLM_PANEL_FIX_MAX_STEPS_CEILING`      | `10`     | the most that may be raised to (at least `2`)                |
| `LIZARD_LLM_DOCTOR_TABLE_BATCH_SIZE`          | `25`     | tables the schema doctor sends per model call                |
| `LIZARD_LLM_DOCTOR_BATCH_CHAR_BUDGET`         | `24000`  | size of one doctor batch, in characters                      |
| `LIZARD_LLM_DOCTOR_CONCURRENCY`               | `4`      | doctor batches run at once                                   |
| `LIZARD_LLM_DOCTOR_MAX_TAGS_PER_TABLE`        | `4`      | tags the doctor may suggest per table                        |
| `LIZARD_LLM_DOCTOR_CANDIDATE_TABLES`          | `12`     | tables considered as the target of one possible relationship |
| `LIZARD_LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET`    | `20000`  | size of the table-name list the doctor sees                  |
| `LIZARD_LLM_DOCTOR_BATCH_TIMEOUT`             | `180000` | longest one doctor batch may run (at least `1000`)           |
| `LIZARD_LLM_DOCTOR_CACHE_TTL_SECONDS`         | `604800` | how long doctor results are kept                             |
| `LIZARD_LLM_INDEX_DOCTOR_BATCH_SIZE`          | `20`     | query groups the index doctor sends per model call           |
| `LIZARD_LLM_INDEX_DOCTOR_BATCH_CHAR_BUDGET`   | `30000`  | size of one index doctor batch, in characters                |
| `LIZARD_LLM_INDEX_DOCTOR_CONCURRENCY`         | `4`      | index doctor batches run at once                             |

### Sign-in and single sign-on

Access in Lizard is by team: each team is granted connections (read, or read & write), and each member has a role on the team — **reader**, **editor** (can write where the team has write access) or **manager** (manages the team). Admins are simply the members of the built-in `admin` team. How people get into those teams depends on `LIZARD_AUTH_MODE`:

| Mode       | Sign-in                                                        | Team membership                                                                     |
| ---------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `password` | Email + password; the admin comes from `LIZARD_ADMIN_PASSWORD` | Managed in Lizard, from each team's page                                            |
| `sso`      | `/login` goes straight to the identity provider                | From the provider's `roles` claim, re-applied at every sign-in; read-only in Lizard |
| `hybrid`   | Password form plus a **Continue with …** button                | SSO users from the provider; password users managed in Lizard                       |

Sign-in validity depends on how the user signed in, in days: SSO sessions last `LIZARD_SSO_SESSION_TTL_DAYS` (default `1`) and password sessions last `LIZARD_PASSWORD_SESSION_TTL_DAYS` (default `30`).

SSO is OpenID Connect (authorization code + PKCE) against any standards-compliant provider, configured with one URL:

```
LIZARD_SSO_URL=https://CLIENT_ID:CLIENT_SECRET@keycloak.acme.io/realms/corporate?name=Keycloak&domain=acme.io
```

The part after `@` is the issuer — it must serve `<issuer>/.well-known/openid-configuration`. Its path differs per provider:

| Provider           | `LIZARD_SSO_URL`                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| Microsoft Entra ID | `https://<application-id>:<secret-value>@login.microsoftonline.com/<tenant-id>/v2.0?name=Microsoft` |
| Okta               | `https://<client-id>:<secret>@<org>.okta.com/oauth2/default?name=Okta`                              |
| Keycloak           | `https://<client-id>:<secret>@keycloak.acme.io/realms/<realm>?name=Keycloak`                        |

For **Entra ID**, take every value from the app registration's _Overview_ and _Certificates & secrets_ pages:

- `<application-id>` is the _Application (client) ID_ and `<tenant-id>` the _Directory (tenant) ID_ (a GUID; a verified domain such as `acme.onmicrosoft.com` works too).
- Use the secret's **Value**, not its _Secret ID_. The value is shown only once, when you create it.
- Keep `/v2.0` at the end. Without it Entra serves its v1 metadata, whose issuer (`https://sts.windows.net/<tenant-id>/`) doesn't match.
- Use your own tenant, never `common`, `organizations` or `consumers` — their metadata has a `{tenantid}` placeholder as the issuer, so sign-in fails.

Options: `name` labels the sign-in button, `domain` (repeatable) restricts which email domains may sign in, `scope` overrides the default `openid email profile`. Register `<your Lizard URL>/api/auth/sso/callback` as the redirect URI; Lizard derives its own URL from `X-Forwarded-Proto`/`X-Forwarded-Host` unless `LIZARD_PUBLIC_URL` is set.

**Roles.** The provider decides which teams a user is in through a `roles` claim in the **ID token** — an array of strings:

| Value                                     | Result                             |
| ----------------------------------------- | ---------------------------------- |
| `admin`                                   | admin (member of the `admin` team) |
| `finance:reader` / `:editor` / `:manager` | the `finance` team with that role  |

Every value must be exactly one of these. A team without a role (`finance`), a team with an unknown role (`finance:owner`, `finance:Editor`) and a valid role on a team that doesn't exist (`ghost:editor`) are all ignored and logged — never guessed. Team names and roles match exactly, case included, and use the team's **name** (its system identifier), not its label; the highest role wins if a team appears twice. At every sign-in the user's memberships are replaced with exactly what the claim says: a team or role removed at the provider is removed in Lizard, including `admin`. A sign-in whose roles match no team is refused, so nobody gets an account without a Lizard role. If that person already had an account, their existing sessions are signed out; their memberships are removed too when the token carries a `roles` claim that matches nothing, but kept when the claim is missing altogether, so a broken claim mapping at the provider can't wipe everyone's teams. Connection grants stay configured per team in Lizard.

Each provider puts roles in the ID token differently:

- **Entra ID** — define app roles (`admin`, `finance:reader`, …) on the app registration and assign them under _Enterprise applications → Users and groups_; Entra emits them as `roles` by default. Enable the optional `email` claim. Entra doesn't send `email_verified`, so an Entra sign-in can create a new account but can't link to an existing Lizard account with the same email — delete that account first, or sign that person in with a password in `hybrid` mode.
- **Keycloak** — create client roles on the Lizard client, then add a _User Client Role_ mapper (client = your Lizard client, token claim name `roles`, multivalued, **Add to ID token** on) under _Client scopes → <client>-dedicated_. Check it with _Client scopes → Evaluate → Generated ID token_.
- **Okta** — add a `roles` claim to the authorization server, included in the ID token.
- **Google** — Google's OIDC never sends roles or groups, so it can't drive team membership on its own.

Other rules: an email the provider marks unverified is refused; an SSO sign-in links to an existing account with the same email only when the provider marks it verified (`email_verified: true`), and never to an account already linked to a different identity from the same provider; a linked account keeps its password, which the user and admins can still change in `hybrid`; a user disabled in Lizard can't sign in; and in `sso` mode creating users, setting passwords and the first-run setup form are all switched off. Signing out lands on `/login?signedOut=1` rather than bouncing straight back to the provider. Because roles are only read at sign-in, removing someone at the provider takes effect at their next sign-in — disable them in Lizard to cut access immediately.

When a sign-in fails, the user sees a short message and the server logs `SSO callback failed` (or `SSO sign-in could not start`) with the details to fix it: the step that failed (`discovery`, `token exchange` or `sign-in`), the issuer and redirect URI used, the provider's error code and description, the claim names in the ID token, the roles it sent and which teams didn't match, and a `cause` with the likely fix. For example, `invalid_grant` usually means the redirect URI registered at the provider doesn't exactly match the logged `redirectUri`.

### Apps and API keys

An app lets a script or another tool call Lizard's API without a person signing in. Anyone can create one under **Settings → Apps**: name it, pick its role and connections, then add a key. Lizard shows the ready-made header once; send it with every request:

```
curl -H "Authorization: Basic <key>" https://lizard.example.com/api/connections
```

`<key>` is the base64 of `<app-id>:<secret>`, so `curl -u <app-id>:<secret>` works too.

| Role   | The app can                                              |
| ------ | -------------------------------------------------------- |
| Reader | Browse tables, run read-only queries and view dashboards |
| Editor | Everything a reader can, plus create and edit dashboards |

- An app never does more than its owner can, and only reaches the connections picked for it. You can only give it a role you hold on a team. If the owner loses a role or a connection, so does the app; if the owner is disabled, the app stops working.
- When single sign-on manages the owner's teams, the app also stops working once the owner hasn't signed in for 30 days. It works again after their next sign-in.
- Whatever its role, an app can't share or delete dashboards, change table rows, or manage users, teams, connections or other apps. Dashboards it creates are private to its owner.
- Keys expire after 7 to 365 days (90 by default) and stop working as soon as you delete them. Changing your password doesn't affect them.
- Backups don't include keys, and restoring one deletes the existing keys, so create new ones afterwards.
- An app that sends more than `LIZARD_APP_REQUESTS_PER_MINUTE` requests in a minute gets a `429` response.
- The audit log records an app's queries under its owner, with the app's name.
- Admins can see everyone's apps and delete them or their keys, but only the owner can change an app or create keys.

### MCP

AI tools that support MCP can work with dashboards at `/api/mcp`, signed in with an app's key:

```json
{
  "mcpServers": {
    "lizard": {
      "type": "http",
      "url": "https://lizard.example.com/api/mcp",
      "headers": { "Authorization": "Basic <key>" }
    }
  }
}
```

It has one tool, `dashboard`, which can find and read dashboards, list the app's connections and try a query. With the editor role it can also create dashboards, change them, and add or update panels. It can't delete anything.

- Every panel's query is tested before saving. Panels that work are saved, and the AI gets an error for the others.
- The AI sees up to 5 rows of each result.
- Keep the dashboard open to watch panels appear as they're added.
- Every change is kept in the dashboard's history, so you can go back.

### Metadata database

Lizard's own state — connections, users and sessions, teams, overrides, virtual relationships, dashboards, audit log — lives in one metadata database, picked by `LIZARD_METADATA_URL`:

| Value                                    | Store                                                     |
| ---------------------------------------- | --------------------------------------------------------- |
| _(unset)_                                | SQLite at `./data/lizard.sqlite`                          |
| `sqlite://data/lizard.sqlite`            | SQLite, path relative to the working directory            |
| `sqlite:///var/lib/lizard/lizard.sqlite` | SQLite, absolute path                                     |
| `postgres://user:pass@host:5432/lizard`  | Postgres (`postgresql://` works too; `?sslmode=` honored) |
| `postgres://…/app?schema=lizard`         | Postgres, in schema `lizard` instead of `public`          |

**SQLite** is the zero-setup default and is right for a single Lizard process. **Postgres** is for running several instances behind a load balancer (several Kubernetes pods, for example), together with a Redis `LIZARD_CACHE_URL`: every instance shares the same state, and the small in-memory caches Lizard keeps (connections, overrides, tags) stay in step across instances through Postgres `LISTEN`/`NOTIFY` — a change saved on one instance invalidates the caches on all of them. They also expire after `LIZARD_METADATA_CACHE_TTL_SECONDS` (default `3600`), so a missed notification only leaves an instance out of date for that long. Redis carries the rest: when a connection is edited or deleted, every instance closes its pools to it, so without Redis the other instances keep using the old host and credentials until they restart. Point it at a database whose user can create tables; `LIZARD_METADATA_POOL_MAX_SIZE` caps how many connections each instance opens (default `10`).

On Postgres the tables go in the `public` schema unless the URL names another with `?schema=` (lowercase letters, digits and underscores). Lizard creates the schema if it's missing (the user then needs `CREATE` on the database) and pins every connection's `search_path` to it via the `options` startup parameter — so Lizard can share a database with an application, or two Lizard deployments can share one database in separate schemas without seeing each other's data. If you connect through a pooler such as PgBouncer, make sure it forwards the `options` startup parameter.

The tables are created and upgraded automatically at startup by [Kysely migrations](migrations/) — one file per table, written once with Kysely's schema builder and run on either backend. Replicas starting together are safe: on Postgres the migrator holds an advisory lock while it runs. To change the tables, add `migrations/<Date.now()>_<name>.ts` exporting `up(db)` and register it in `migrations/list.ts`. There is no built-in copy between backends, so pick one before the data matters.

Preference and row-history saves are queued and committed in one transaction per batch: once `LIZARD_PREFS_FLUSH_INTERVAL` / `LIZARD_HISTORY_FLUSH_INTERVAL` (default `1000`) elapses or `LIZARD_PREFS_BATCH_SIZE` / `LIZARD_HISTORY_BATCH_SIZE` (default `500`) writes are pending, whichever comes first. Pending writes are flushed on shutdown, and history reads flush first.

### Cache and file storage

Lizard separates caching and file storage from its relational metadata:

- **Cache (`LIZARD_CACHE_URL`)**:
  - `sqlite://./data/cache.sqlite` (relative) or `sqlite:///var/lib/lizard/cache.sqlite` (absolute) uses a SQLite file via Keyv. `file://` is not accepted.
  - `redis://[:password@]host:6379[/db]` or `rediss://...` connects to Redis.
    When Redis is enabled, every instance shares it: live updates, schema refreshes, export downloads, query and catalog caches, and per-connection query limits all work across instances.
  - Dashboard panel results are cached for the panel's `cacheSeconds`, then served stale for up to `LIZARD_QUERY_STALE_SECONDS` while a background query refreshes them — so slow panels only make a viewer wait on a cold cache.
- **File storage (`LIZARD_STORAGE_URL`)**:
  - `file://./data` (or an absolute path `file:///var/lib/lizard/data`) mounts local directory storage.
  - `s3://<key>:<secret>@<host>/<bucket>` configures Amazon S3 or MinIO compatible storage (supports `?region=...`, `&use_ssl=false`, `&url_style=path|vhost`, and `&prefix=...`).
    Used for user file uploads (CSV, XLSX, Parquet, SQLite) queried natively via DuckDB.

### Storage connections

A storage can also be queried directly as a connection (read-only), using `duckdb://`, `delta://`, or `iceberg://` URLs whose host is the storage name:

- `duckdb://<storage>/<path>` reads files (CSV, TSV, Parquet, JSON, Excel, SQLite, DuckDB) natively via DuckDB.
- `delta://<storage>/<path>` and `iceberg://<storage>/<path>` read Delta Lake and Apache Iceberg tables. Every folder containing `_delta_log` (Delta) or `metadata/*.metadata.json` (Iceberg) becomes a table; folders with a `$` or `_$` path segment (cloud temp folders such as `_$azuretmpfolder$`) are ignored. A connection pointed directly at a table loads that single table.

Lake connections support three layouts, chosen with the Layout toggle in the connection form or `?layout=<mode>` on the URL:

| Layout           | Discovery                       | Schema and table names                                                                                                       |
| ---------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `flat` (default) | folders directly under the path | everything in `main`; each folder is a table                                                                                 |
| `recursive`      | any depth                       | everything in `main`; relative folder path segments joined with `_` (`sales/orders/current` → `sales_orders_current`)        |
| `hive`           | any depth                       | parent folders become schemas and the last folder is the table (`sales/orders` → `sales.orders`; `.db` suffixes are dropped) |

Table discovery is cached per connection; refreshing the connection re-scans the storage.

### DuckDB engine

`LIZARD_DUCKDB_URL` picks where Lizard's DuckDB work runs — federated (cross-connection) queries, MongoDB via SQL, and file connections:

| Value                                                     | Mode                                                                                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memory://` (default)                                     | Embedded, in-memory — a private DuckDB per query, locked down (no local file access, configuration frozen); large queries spill to the system temp directory              |
| `file:///var/lib/lizard/duckdb` or `file://./data/duckdb` | Embedded, but large queries **spill to disk** in that directory (`temp_directory`) instead of running out of memory; relative paths resolve against the working directory |
| `http://:<token>@localhost:9494`                          | A **DuckDB server** (DuckDB ≥ 2.0, Quack protocol) over plain HTTP                                                                                                        |
| `https://:<token>@duck.internal:9494`                     | The same over HTTPS                                                                                                                                                       |

Start a server with `duckdb -serve` (it prints its address and token) or `CALL quack_serve('quack:localhost:9494', token = '…')`. The token goes in the URL's password slot, like the credentials in the other `*_URL` settings; the username is ignored, so `http://default:<token>@…` works too, and `@ : / ? # %` in the token must be percent-encoded. Lizard maps `http(s)://host:port` to DuckDB's `quack:host:port`; the scheme you write is the one used, for any host. The value is validated at startup — a missing port, a missing or short token, a path or any query parameter stops the server with a clear message — and the token is never logged (it appears as `:***@`).

With a server:

- **Federated queries and MongoDB SQL run on the server** — cross-connection queries, SQL mode on a MongoDB connection, and the MongoDB SQL the AI tools and relationship checks issue. Each connection is attached there read-only, under its own name: freshly the first time a Lizard process uses it (so a restart never reuses old credentials), then reused. Editing or renaming a connection detaches it, retried on the next query if the server was unreachable.
- **Queries are checked before they run.** The server is shared and can't be locked down per session, so Lizard parses each query (`json_serialize_sql`) and rejects it if it names a connection outside the query's scope — even one another query already attached — or calls a file, environment or remote-access function (`read_*`, `glob`, `getenv`, `*_scan`, `*_query`, …).
- **The server must reach your databases itself** — `localhost` means the server's machine.
- **Connection credentials stay attached on the server** between queries. Run it on a trusted host, bound to localhost or behind a TLS-terminating proxy, and don't give other DuckDB clients its token.
- **Cancelling or timing out a query stops Lizard waiting, not the server** — the statement runs to completion there. Connecting and attaching are bounded by the same timeout, so an unresponsive server can't hold Lizard's federation slots.
- **Stays in-process:** only queries that include a file connection, and file-connection browsing — their cache lives on Lizard's disk. Everything else uses the server, including parameterised queries (sent as `PREPARE` / `EXECUTE`, since the protocol doesn't carry driver-bound parameters).

Every embedded DuckDB is capped at `LIZARD_DUCKDB_MEMORY_LIMIT` of memory and `LIZARD_DUCKDB_THREADS` threads, and spills to disk past that. File, storage and MongoDB-SQL connections each keep one DuckDB open while in use; at most `LIZARD_DUCKDB_MAX_INSTANCES` of each kind stay open, and the least recently used one closes to make room. Size memory as roughly `LIZARD_DUCKDB_MEMORY_LIMIT` × the number of those connections busy at once.

Each running DuckDB query also holds one of Node's libuv worker threads until it finishes, and file reads and password hashing share those threads. The Docker image sets `UV_THREADPOOL_SIZE=16` (Node's own default is 4); raise it if many heavy DuckDB panels run at once. Set it in the container's environment (for example a Kubernetes `env:` entry), not in `.env`: Node reads it only at startup.

To watch it work, run in the server's console after a federated query in Lizard:

```sql
SELECT database_name, type, readonly FROM duckdb_databases() ORDER BY 1;
```

(Avoid selecting `path` there in a shared session — for Postgres/MySQL attachments it can include the connection string.)

### Audit log retention

Every query, every write and every page of rows opened in a table (`browse`: the filter with its values, sort, limit and offset, without the column list) goes into the audit log, so it grows with **usage, not data size** — a dashboard with auto-refresh on keeps writing entries with nobody watching (ten panels at 30s is roughly 28,800 rows/day, ~18MB, from one browser tab). Left unbounded that's hundreds of MB a month in the same metadata database as the rest of Lizard's state.

Retention is therefore tiered, because the log holds two different things:

- **Reads** (`browse`, `query`, `query_cached`, `federated_query`, `mongo_query`) are machine-driven telemetry — high volume, useful briefly. Default: **30 days**.
- **Writes** (`create`, `update`, `delete`, `import`) plus **anything that errored** are the audit trail proper — who changed what. Human-driven, so a year of them costs on the order of 100MB. Default: **365 days**.

A row cap (`LIZARD_AUDIT_MAX_ROWS`) applies on top, since age alone doesn't bound disk if traffic spikes inside the window. Over the cap, the oldest successful **reads** go first and writes and errors are never removed, so a busy app or dashboard can't push out the record of who changed what. Pruning runs opportunistically as entries are written and once at startup — there's no scheduler to configure, and no separate maintenance command to remember.

The audit tab shows the total number of matching entries and, with the `export` feature on, downloads everything that matches the current filters as CSV. Times are shown, filtered and exported in your timezone.

Audit rows are **buffered and written in batches** — one multi-row `INSERT` per batch instead of a write inside every query request, which keeps metadata writes off the hot query path on either backend. Reads of the log flush first — including any batch already being written — so the audit tab never misses an action that just happened. One batch is written at a time; entries that arrive meanwhile go out together in the next one. A normal shutdown writes the buffer out first. A crash or `kill -9` loses what is still in it, which `LIZARD_AUDIT_FLUSH_INTERVAL` keeps to about a second; `LIZARD_AUDIT_BATCH_SIZE=1` writes without waiting.

Every entry records **who** performed the action as the acting user's id, which the audit view joins back to their email for display. Filtering by a person is therefore an exact, indexed match rather than a text search, and stays correct if their email ever changes. An entry whose user has since been deleted falls back to showing the raw id — an audit trail should still say _something_ about who acted.

Retention is a security control here, not just disk hygiene: entries store the full SQL text, which routinely embeds literal values (`WHERE email = '...'`). The log is therefore a copy of sensitive data living outside the database it came from, and the read window bounds how long that copy survives. Shorten it if that matters more to you than query history.

## Development

### Local database fleet

`npm run db:up` starts six seeded databases with Docker Compose: three Postgres, two MySQL and one MongoDB. They share one customer domain (`users_service` and `orders_service` on Postgres, `support_service` on MySQL, `events_service` on MongoDB) with virtual relationships between them, plus eight demo dashboards, including cross-engine ones. The seeder (`seed/`, its own package) registers the connections in the metadata database named by `LIZARD_METADATA_URL` once the app's migrations have created it; the dashboards belong to `LIZARD_ADMIN_EMAIL`. The Pagila and Sakila sample databases are opt-in. Connection details, logins and the `SEED_*` switches are in [seed/README.md](seed/README.md).

### Commands

```bash
npm run dev              # dev server on :3111
npm test                 # guard adversarial suite + database unit tests (metadata on SQLite)
LIZARD_TEST_POSTGRES_URL=postgres://postgres:postgres@localhost:54321/postgres \
  npm run test:pg        # database unit tests with the metadata store on Postgres —
                          # one throwaway lizard_test_* database per test file on that server
npm run test:integration # end-to-end test — needs two reachable Postgres databases
                          # matching tests/integration/core.test.ts's connection details
LIZARD_TEST_DUCKDB_URL="http://:…@localhost:9494" \
  npx vitest run tests/integration/duckdb-server.test.ts
                          # federation on a running `duckdb -serve` (seed fleet databases);
                          # skipped when the variable is unset
npm run build             # production build
```

How Lizard works inside is in [ARCHITECTURE.md](ARCHITECTURE.md); rules for contributors and coding agents are in [AGENTS.md](AGENTS.md).

## License

Lizard is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for copyright and attribution.
