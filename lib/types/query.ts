export type QueryTarget = "single" | "federated";
export type SqlDialect = "postgres" | "mysql" | "duckdb";

export interface QueryRequest {
  target: QueryTarget;
  connections: string[]; // connection names
  sql: string;
  dialect: SqlDialect;
  // If set, runGuardedQuery may serve a recent result from lib/query-cache
  // instead of re-executing (server-side TTL, seconds).
  cacheSeconds?: number;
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

// SavedQuery is gone. Saving a result from Explore now creates a *page* — a
// one-block Dashboard (see lib/types/dashboard.ts) — so that a saved result
// opens as something you read rather than a query you replay. Pages already
// carry everything SavedQuery had (owner, shared, tags, pins) plus layout,
// variables, refresh and result caching.
