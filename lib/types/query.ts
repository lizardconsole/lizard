export type QueryTarget = "single" | "federated";
export type SqlDialect = "postgres" | "mysql" | "duckdb";

// The one shape a signal travels in across every layer that acquires a DB
// connection or runs a query, so it can be threaded straight through
// (getClient(..., opts) -> client.query(sql, params, opts)) without
// restructuring at each hop.
export interface AbortOptions {
  signal: AbortSignal;
}

export interface QueryRequest {
  target: QueryTarget;
  connections: string[]; // connection names
  sql: string;
  dialect: SqlDialect;
  // If set, runGuardedQuery may serve a recent result from lib/query-cache
  // instead of re-executing (server-side TTL, seconds).
  cacheSeconds?: number;

  params?: unknown[];
}

export interface QueryResultColumn {
  name: string;
  type: string; // best-effort type name
}

export interface QueryResult {
  columns: QueryResultColumn[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
  connections: string[]; // which connections were touched
  sql: string; // the SQL actually executed (pre-wrap)
}
