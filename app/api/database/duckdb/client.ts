import type { DuckDBValue } from "@duckdb/node-api";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import { FEDERATED_QUERY_TIMEOUT_MS } from "@/config";
import { withTimeout } from "@/lib/timeout";
import { quoteIdentifier } from "@/lib/utils";
import { bindAbort, QueryCancelledError, type DbClient } from "../pool/pools-helper";
import { getPooledFileInstance } from "./pool";

export class DuckdbFileClient implements DbClient {
  constructor(private readonly conn: ConnectionConfig) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    const instance = await withTimeout(
      getPooledFileInstance(this.conn),
      FEDERATED_QUERY_TIMEOUT_MS,
      `Timed out loading file connection "${this.conn.name}"`,
      { signal: opts.signal },
    );
    const session = await instance.connect();
    const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(FEDERATED_QUERY_TIMEOUT_MS)]);
    const detach = bindAbort(signal, () => {
      try {
        session.interrupt();
      } catch {}
    });
    try {
      await session.run(`USE ${quoteIdentifier(this.conn.name)}.${quoteIdentifier(this.conn.database)}`);
      if (signal.aborted) throw new QueryCancelledError();
      const reader = await session.runAndReadAll(sql, params as DuckDBValue[] | undefined);
      const rows = reader.getRowObjectsJson() as Record<string, unknown>[];
      return {
        rows,
        rowCount: rows.length,
        fields: reader.columnNames().map((name) => ({ name })),
      };
    } finally {
      detach();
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
