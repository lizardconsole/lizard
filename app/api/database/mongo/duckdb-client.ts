import { type DuckDBValue } from "@duckdb/node-api";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import { guardSql, MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS } from "@/config";
import { withTimeout } from "@/lib/timeout";
import { getPooledMongoDuckDBInstance } from "./duckdb-pool";
import { bindAbort, QueryCancelledError, type DbClient } from "../pool/pools-helper";

export class MongoDuckdbClient implements DbClient {
  constructor(
    private readonly conn: ConnectionConfig,
    private readonly timezone: string,
  ) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    const { wrappedSql } = guardSql(sql, "duckdb");
    const instance = await withTimeout(
      getPooledMongoDuckDBInstance(this.conn, this.timezone),
      FEDERATED_QUERY_TIMEOUT_MS,
      `Timed out attaching mongo connection "${this.conn.name}"`,
      { signal: opts.signal },
    );
    const session = await instance.connect();
    try {
      const deadline = AbortSignal.timeout(FEDERATED_QUERY_TIMEOUT_MS);
      const signal = AbortSignal.any([opts.signal, deadline]);
      const detach = bindAbort(signal, () => {
        try {
          session.interrupt();
        } catch {}
      });
      try {
        const reader = await session.runAndReadAll(wrappedSql, params as DuckDBValue[] | undefined);
        const columnNames = reader.columnNames();
        const rawRows = reader.getRowObjectsJson() as Record<string, unknown>[];
        const rows = rawRows.length > MAX_ROWS ? rawRows.slice(0, MAX_ROWS) : rawRows;
        return {
          rows,
          rowCount: rows.length,
          fields: columnNames.map((name) => ({ name })),
        };
      } finally {
        detach();
      }
    } finally {
      session.disconnectSync();
    }
  }

  release() {}

  [Symbol.dispose]() {
    this.release();
  }

  cancel() {}

  async beginTransaction() {}

  async commit() {}
  async rollback() {}
}
