import type { DuckDBValue } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type ConnectionConfig, type AbortOptions } from "@/lib/types";
import { FEDERATED_QUERY_TIMEOUT_MS } from "@/config";
import { withTimeout } from "@/lib/timeout";
import { quoteIdentifier } from "@/lib/utils";
import { bindAbort, QueryCancelledError, type DBClient } from "../pool/pools-helper";
import { acquireFileInstance } from "./pool";

export class DuckdbFileClient implements DBClient {
  constructor(private readonly conn: ConnectionConfig) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    const acquiring = acquireFileInstance(this.conn);
    let lease;
    try {
      lease = await withTimeout(acquiring, FEDERATED_QUERY_TIMEOUT_MS, `Timed out loading file connection "${this.conn.name}"`, {
        signal: opts.signal,
      });
    } catch (e) {
      void acquiring.then((late) => late.release()).catch(() => {});
      throw e;
    }
    using _lease = lease;
    const session = await lease.instance.connect();
    const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(FEDERATED_QUERY_TIMEOUT_MS)]);
    const detach = bindAbort(signal, () => {
      try {
        session.interrupt();
      } catch {}
    });
    try {
      await session.run(`USE ${quoteIdentifier(this.conn.name)}.${quoteIdentifier(FILE_CONNECTION_SCHEMA)}`);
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
