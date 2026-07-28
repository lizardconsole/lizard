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

export interface SavedQuery {
  id: string;
  name: string;
  nlPrompt: string | null;
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
  ownerId: string;
  // Visible to everyone when true (default); otherwise only its owner (or an
  // admin) can see/run/delete it — mirrors SavedView's owner+shared model.
  shared: boolean;
  // Freeform, user-typed labels for grouping — a federated query can touch
  // several connections at once, so it has no single natural "home" the way
  // a per-table SavedView does; tags are how a large query library stays
  // browsable instead of one flat pile.
  tags: string[];
  createdAt: string;
  // Per-requesting-user pin state (saved_query_pins table) — stamped onto
  // API responses by the saved-queries routes, absent in raw store reads.
  pinned?: boolean;
}
