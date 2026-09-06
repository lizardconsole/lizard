// Database-connection timeouts/limits in one place. Excludes the short
// connectivity-check timeouts used by "Test connection" (a separate concern
// from bounding an actual query's execution time).
import { env } from "./env";

export const POSTGRES_READ_STATEMENT_TIMEOUT_MS = env.int("LIZARD_POSTGRES_READ_STATEMENT_TIMEOUT_MS", 30_000);
export const POSTGRES_WRITE_STATEMENT_TIMEOUT_MS = env.int("LIZARD_POSTGRES_WRITE_STATEMENT_TIMEOUT_MS", 15_000);
export const POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS = env.int(
  "LIZARD_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS",
  15_000,
);
export const POSTGRES_CONNECT_TIMEOUT_MS = env.int("LIZARD_POSTGRES_CONNECT_TIMEOUT_MS", 8_000);

// MySQL has no startup-parameter equivalent of statement_timeout, so this is
// applied per-connection instead — kept in sync with the postgres read timeout.
export const MYSQL_READ_MAX_EXECUTION_TIME_MS = env.int("LIZARD_MYSQL_READ_MAX_EXECUTION_TIME_MS", 30_000);
export const MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S = env.int("LIZARD_MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S", 15);

// Deliberately below POSTGRES_CONNECT_TIMEOUT_MS so ours wins the race and
// produces a useful log line instead of pg's generic one; mysql2 has no
// acquire bound of its own at all.
export const DB_ACQUIRE_TIMEOUT_MS = env.int("LIZARD_DB_ACQUIRE_TIMEOUT_MS", 7_000);

export const DB_CANCEL_TIMEOUT_MS = env.int("LIZARD_DB_CANCEL_TIMEOUT_MS", 2_000);

// Federated (cross-connection) queries run through an embedded DuckDB, bounded
// separately from a single connection's own statement timeout.
export const FEDERATED_QUERY_TIMEOUT_MS = env.int("LIZARD_FEDERATED_QUERY_TIMEOUT_MS", 45_000);
export const FEDERATED_QUERY_CONCURRENCY = env.int("LIZARD_FEDERATED_QUERY_CONCURRENCY", 8);

// How long an idle connection pool survives before being closed and forgotten.
export const POOL_IDLE_TTL_MS = env.int("LIZARD_POOL_IDLE_TTL_MS", 10 * 60_000);

// Page size for /api/connections, and the ceiling on what it will ever return.
export const DEFAULT_CONNECTION_PAGE = env.int("LIZARD_DEFAULT_CONNECTION_PAGE", 20);
export const MAX_CONNECTION_PAGE = env.int("LIZARD_MAX_CONNECTION_PAGE", 100);

// At or below this many options, pickers render a plain Select instead of a
// search-as-you-type combobox.
export const CONNECTION_PICKER_SELECT_THRESHOLD = env.int("LIZARD_CONNECTION_PICKER_SELECT_THRESHOLD", 12);
export const SCHEMA_PICKER_SELECT_THRESHOLD = env.int("LIZARD_SCHEMA_PICKER_SELECT_THRESHOLD", 12);

export const CATALOG_CACHE_TTL_MS = env.int("LIZARD_CATALOG_CACHE_TTL_MS", 300_000);
export const CATALOG_INTROSPECT_CONCURRENCY = env.int("LIZARD_CATALOG_INTROSPECT_CONCURRENCY", 8);
export const CATALOG_CACHE_MAX_COLUMNS = env.int("LIZARD_CATALOG_CACHE_MAX_COLUMNS", 400_000);
export const CATALOG_INTROSPECT_TIMEOUT_MS = env.int("LIZARD_CATALOG_INTROSPECT_TIMEOUT_MS", 20_000);

// Multiplies with CATALOG_INTROSPECT_CONCURRENCY (connections in flight), so
// the ceiling on concurrent mongo round-trips is the product of the two.
export const MONGO_COLLECTION_INTROSPECT_CONCURRENCY = env.int("LIZARD_MONGO_COLLECTION_INTROSPECT_CONCURRENCY", 6);

// Deliberately below the read pool's own max, so a wide dashboard queues here
// instead of starving browse/CRUD on the same connection.
export const SINGLE_QUERY_CONCURRENCY_PER_CONNECTION = env.int("LIZARD_SINGLE_QUERY_CONCURRENCY_PER_CONNECTION", 8);

export const DEFAULT_PANEL_CACHE_SECONDS = env.int("LIZARD_DEFAULT_PANEL_CACHE_SECONDS", 60);
export const DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS = env.int("LIZARD_DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS", 300);

// Spread applied to auto-refreshing panels so they don't all refetch in lockstep.
export const PANEL_REFRESH_MAX_JITTER_MS = env.int("LIZARD_PANEL_REFRESH_MAX_JITTER_MS", 5_000);

export const MAX_RESULT_ROWS = env.int("LIZARD_MAX_RESULT_ROWS", 1000);

// Above this, browse reports the cached estimate instead of running an exact
// count(*) — a full scan on both Postgres and Mongo.
export const EXACT_COUNT_ROW_LIMIT = env.int("LIZARD_EXACT_COUNT_ROW_LIMIT", 100_000);
