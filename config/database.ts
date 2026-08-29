// Every database-connection timeout/limit in one place — previously scattered
// as magic numbers across the postgres/mysql pool files and the DuckDB
// federation engine. Change a number here instead of hunting through three
// different driver-specific files.
//
// Deliberately excludes the short (7s) connectivity-check timeouts used by
// "Test connection"/database discovery (app/api/database/postgres/pool.ts) —
// those are a separate concern (fail fast on an unreachable host) from the
// timeouts here, which bound an actual query's execution time.

// ---------- Postgres ----------

// How long the server itself will run a single statement before killing it.
// Read pools are what AI/Explore/dashboard queries run through; write is
// CRUD-only, where the risk is lock contention rather than a runaway scan.
export const POSTGRES_READ_STATEMENT_TIMEOUT_MS = 30_000;
export const POSTGRES_WRITE_STATEMENT_TIMEOUT_MS = 15_000;
// A transaction left idle (client stalled between statements) gets killed
// rather than holding a connection/locks indefinitely.
export const POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS = 15_000;
export const POSTGRES_CONNECT_TIMEOUT_MS = 8_000;

// ---------- MySQL ----------

// mysql2/MySQL has no startup-parameter equivalent of statement_timeout, so
// this is set per-connection instead (see app/api/database/mysql/pool.ts).
// Kept numerically in sync with POSTGRES_READ_STATEMENT_TIMEOUT_MS so both
// engines give AI-generated queries the same execution budget.
export const MYSQL_READ_MAX_EXECUTION_TIME_MS = 30_000;
export const MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S = 15;

// ---------- shared across engines ----------

// How long getClient() waits for pool.connect()/pool.getConnection() before
// giving up — a connection that looks idle to the pool but is actually dead
// on the wire would otherwise hang here forever with nothing logged.
// Deliberately below POSTGRES_CONNECT_TIMEOUT_MS. pg-pool bounds the acquire
// itself with that value, so at equal settings the two deadlines fired at the
// same instant and whichever error surfaced was a coin flip. Ours wins the race
// on purpose: pg's reads "timeout exceeded when trying to connect", while ours
// names the connection and role — the difference between a usable log line and
// a useless one across a fleet of this size. mysql2 has no acquire bound at
// all, so there it is the only one.
export const DB_ACQUIRE_TIMEOUT_MS = 7_000;

// Total budget for the dedicated connection that carries a pg_cancel_backend /
// KILL QUERY (see postgres/cancel.ts). Short because a cancel is only worth
// issuing while the query is still running, and the caller has already given
// up: past this we fall back to dropping the socket.
export const DB_CANCEL_TIMEOUT_MS = 2_000;

// ---------- DuckDB federation ----------

// Federated (cross-connection) queries run through an embedded DuckDB that
// ATTACHes every involved connection — bounded separately from a single
// connection's statement timeout since it's a different engine/process.
export const FEDERATED_QUERY_TIMEOUT_MS = 45_000;

// How many federated (DuckDB) queries may be attaching/running at once,
// fleet-wide. Each one opens its own direct connection per attached source —
// entirely outside PoolRegistry's per-connection caps (postgres/pool.ts) —
// so without a ceiling here a burst of concurrent federated queries can
// exhaust connection slots on customer source databases in exactly the way
// the pool's own `max` was designed to prevent for single-target queries.
export const FEDERATED_QUERY_CONCURRENCY = 8;

// How long a connection's pool survives with no queries before it's closed
// and forgotten. Without this the pool cache only ever grew — one entry per
// (connection, role) for the life of the process, which at a database per
// microservice is thousands of live pools, most for a connection someone
// opened once. Generous enough that an actively-used connection never pays to
// reconnect; short enough that browsing a few hundred databases doesn't leave
// a pool behind for each.
export const POOL_IDLE_TTL_MS = 10 * 60_000;

// ---------- connection registry ----------

// Page size for /api/connections when the caller doesn't ask for one, and the
// hard ceiling on what it will ever return in one response.
//
// Applied whether or not a search term was given: with a database per
// microservice the registry runs to thousands of rows, and an endpoint that
// only ever fills a dropdown has no business shipping all of them. The
// pickers search rather than scroll (see ConnectionsCombobox), so the page
// only has to be big enough to be worth reading.
export const DEFAULT_CONNECTION_PAGE = 20;
export const MAX_CONNECTION_PAGE = 100;

// At or below this many connections total, pickers render a plain Select
// (every option loaded once) instead of the search-as-you-type combobox.
export const CONNECTION_PICKER_SELECT_THRESHOLD = 12;

// Same idea, one level down: at or below this many schemas within one
// connection, SchemaPicker renders a plain Select instead of a searchable
// combobox — see components/connections/schema-picker.tsx.
export const SCHEMA_PICKER_SELECT_THRESHOLD = 12;

// ---------- introspection ----------

export const CATALOG_CACHE_TTL_MS = 300_000;

export const CATALOG_INTROSPECT_CONCURRENCY = 8;

export const CATALOG_CACHE_MAX_COLUMNS = 400_000;

export const CATALOG_INTROSPECT_TIMEOUT_MS = 20_000;

// Collections introspected in parallel within ONE mongo connection. Multiplies
// with CATALOG_INTROSPECT_CONCURRENCY (connections in flight across the fleet),
// so the ceiling on concurrent mongo round-trips is the product of the two.
export const MONGO_COLLECTION_INTROSPECT_CONCURRENCY = 6;

// ---------- dashboard query load ----------

// Concurrent single-connection queries allowed per connection. Deliberately
// below the read pool's own `max` (12, see postgres/pool.ts) so a wide
// dashboard queues here instead of draining the pool and starving browse/CRUD
// on the same connection — a slower dashboard beats a failing one.
export const SINGLE_QUERY_CONCURRENCY_PER_CONNECTION = 8;

// Server-side cache TTL for a panel whose spec doesn't set its own
// cacheSeconds. Panels have always been created with `cacheSeconds: null`,
// which meant the result cache was never written to at all; treating null as
// "use the default" turns it on for existing dashboards without a migration.
export const DEFAULT_PANEL_CACHE_SECONDS = 60;

// Variable option lists (a select's or autocomplete's source query) change far
// less often than the panels that filter by them, and every control refetches
// on every dashboard load.
export const DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS = 300;

// Panels on an auto-refreshing dashboard all mount together, so without a
// per-panel offset they refetch in lockstep forever. Spread is 20% of the
// interval, capped here.
export const PANEL_REFRESH_MAX_JITTER_MS = 5_000;

// ---------- query results ----------
export const MAX_RESULT_ROWS = 1000;

// Above this, a browse reports the cached estimate instead of running an exact
// count(*) — which is a full scan on both Postgres and Mongo.
export const EXACT_COUNT_ROW_LIMIT = 100_000;
