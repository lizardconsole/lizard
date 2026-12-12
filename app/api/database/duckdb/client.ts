import type { DuckDBValue } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type ConnectionConfig, type AbortOptions } from "@/lib/types";
import { FEDERATED_QUERY_TIMEOUT_MS } from "@/config";
import { deadlineSignal, withTimeout } from "@/lib/timeout";
import { quoteIdentifier } from "@/lib/utils";
import { bindAbort, QueryCancelledError, type DBClient } from "../pool/pools-helper";
import { acquireFileInstance } from "./pool";

export class DuckdbFileClient implements DBClient {
  constructor(private readonly conn: ConnectionConfig) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    using lease = await acquireFileInstance(this.conn, opts);
    const session = await lease.instance.connect();
    const signal = deadlineSignal(opts.signal, FEDERATED_QUERY_TIMEOUT_MS);
    let detach = () => {};
    try {
      detach = bindAbort(signal, () => {
        try {
          session.interrupt();
        } catch {}
      });
      await session.run(`USE ${quoteIdentifier(this.conn.name)}.${quoteIdentifier(FILE_CONNECTION_SCHEMA)}`);
      if (signal.aborted) throw new QueryCancelledError();
      const run = session.runAndReadAll(sql, params as DuckDBValue[] | undefined);
      const reader = await withTimeout(run, FEDERATED_QUERY_TIMEOUT_MS, `Query on "${this.conn.name}" timed out`, opts);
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
