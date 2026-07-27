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
export const DB_ACQUIRE_TIMEOUT_MS = 8_000;

// ---------- DuckDB federation ----------

// Federated (cross-connection) queries run through an embedded DuckDB that
// ATTACHes every involved connection — bounded separately from a single
// connection's statement timeout since it's a different engine/process.
export const FEDERATED_QUERY_TIMEOUT_MS = 45_000;

// ---------- introspection ----------

// How long a connection's schema catalog (tables/columns/FKs) is cached
// before the next request re-introspects it.
export const CATALOG_CACHE_TTL_MS = 60_000;

// ---------- query results ----------

// Row cap enforced on every query result (single-connection and federated
// alike) — keeps a runaway/unfiltered AI-generated query from returning an
// unbounded result set.
export const MAX_RESULT_ROWS = 1000;
