import { logQuery, type QueryLogContext } from "@/lib/logger";
import { withTimeout } from "@/lib/timeout";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";

export type Role = "read" | "write";

interface DbCredentials {
  user: string;
  password: string;
}

export function poolKey(connectionId: string, role: Role): string {
  return `${connectionId}:${role}`;
}

export function roleCredentials(
  conn: Pick<ConnectionConfig, "readUser" | "readPassword" | "writeUser" | "writePassword">,
  role: Role,
): DbCredentials {
  if (role === "read") return { user: conn.readUser, password: conn.readPassword };
  return {
    user: conn.writeUser || conn.readUser,
    password: conn.writePassword ?? conn.readPassword,
  };
}

export function bindAbort(signal: AbortSignal | undefined, onAbort: () => void): () => void {
  if (!signal) return () => {};
  if (signal.aborted) throw new QueryCancelledError();
  signal.addEventListener("abort", onAbort);
  return () => signal.removeEventListener("abort", onAbort);
}

export class QueryCancelledError extends Error {
  constructor(message = "Query cancelled") {
    super(message);
    this.name = "QueryCancelledError";
  }
}

export function once(): (fn: () => void) => void {
  let done = false;
  return (fn) => {
    if (done) return;
    done = true;
    fn();
  };
}

interface PooledQueryResult {
  rows: Record<string, any>[];
  rowCount: number;
  fields: QueryResultField[];
  insertId?: number;
}

export interface QueryResultField {
  name: string;
  dataTypeID?: number;
  columnType?: number;
  tableID?: number;
  columnID?: number;
  sourceTable?: string;
  sourceColumn?: string;
}

export interface DBClient {
  query(sql: string, params: unknown[] | undefined, opts: AbortOptions): Promise<PooledQueryResult>;
  release(): void;
  [Symbol.dispose](): void;
  cancel(): void;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

export function instrument(client: Omit<DBClient, typeof Symbol.dispose>, ctx: QueryLogContext): DBClient {
  return {
    ...client,
    [Symbol.dispose]() {
      client.release();
    },
    async query(...args: Parameters<DBClient["query"]>) {
      const [sql, params] = args;
      const startedAt = performance.now();
      try {
        const res = await client.query(...args);
        logQuery(ctx, sql, params, performance.now() - startedAt, { rowCount: res.rowCount });
        return res;
      } catch (e) {
        logQuery(ctx, sql, params, performance.now() - startedAt, { error: e });
        throw e;
      }
    },
  };
}

export function acquireWithTimeout<T extends { release: () => void }>(
  acquire: Promise<T>,
  ms: number,
  message: string,
  opts: AbortOptions,
): Promise<T> {
  let abandoned = false;
  const tracked = acquire.then((conn) => {
    if (abandoned) conn.release();
    return conn;
  });
  return withTimeout(tracked, ms, message, opts).catch((e) => {
    abandoned = true;
    throw e;
  });
}

export const CLIENT_TIMEZONE = Symbol("lizard.timezone");

export type TimezoneStamped = { [CLIENT_TIMEZONE]?: string };
