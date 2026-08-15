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

// ---------- introspection ----------

// How long a connection's schema catalog (tables/columns/FKs) stays fresh.
// Past this the cache serves the last known catalog *immediately* and
// re-introspects in the background (see lib/introspect/catalog.ts), so this
// is the staleness window, not a stall window — nothing waits on it except
// the very first request for a connection. Schema edits made through Lizard
// call invalidateCatalog() directly, so the TTL only covers changes made
// out-of-band (a migration run elsewhere).
export const CATALOG_CACHE_TTL_MS = 300_000;

// How many connections may be introspected at once when a caller needs a
// catalog spanning many of them.
//
// This matters most in a microservice-per-database fleet, where "the whole
// catalog" can mean a thousand separate hosts: an unbounded fan-out opens a
// thousand TCP handshakes and fires several thousand pg_catalog queries in
// the same tick, which fails as a thundering herd well before any single
// database is the bottleneck. Matches the concurrency global search already
// uses for its own fan-out (lib/data/global-search.ts).
export const CATALOG_INTROSPECT_CONCURRENCY = 8;

// Rough ceiling on how much catalog is kept in memory, counted in columns
// (a stand-in for bytes — columns dominate a catalog's footprint, and
// counting them is free where measuring heap isn't).
//
// Bounding by *column count* rather than by number of connections is what
// makes this hold across very different fleet shapes: a hundred connections
// with enormous schemas and ten thousand microservice databases with a dozen
// tables each both settle at a similar footprint, where a fixed entry count
// either thrashes on one or blows up on the other.
export const CATALOG_CACHE_MAX_COLUMNS = 400_000;

// Caps one connection's introspection. Without it a connection that is
// merely slow (rather than refusing connections outright, which the pool's
// own connect timeout covers) blocks every caller that needs the catalog —
// which for the AI routes means the whole request stalls before the model
// has been asked anything at all. On timeout that connection is reported as
// an error entry and the rest of the fleet proceeds.
export const CATALOG_INTROSPECT_TIMEOUT_MS = 20_000;

// ---------- query results ----------

// Row cap enforced on every query result (single-connection and federated
// alike) — keeps a runaway/unfiltered AI-generated query from returning an
// unbounded result set.
export const MAX_RESULT_ROWS = 1000;
