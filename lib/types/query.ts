export type QueryTarget = "single" | "federated";
export type SqlDialect = "postgres" | "mysql" | "duckdb";

export interface AbortOptions {
  signal: AbortSignal;
}

export interface QueryRequest {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
  cacheSeconds?: number;

  maxRows?: number;

  params?: unknown[];
}

export interface QueryResultColumn {
  name: string;
  type: string;
  sourceSchema?: string;
  sourceTable?: string;
  sourceColumn?: string;
}

export interface QueryResult {
  columns: QueryResultColumn[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
  connections: string[];
  sql: string;
}
