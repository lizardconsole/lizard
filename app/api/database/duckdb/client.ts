import type { DuckDBValue } from "@duckdb/node-api";
import { sqlSchema, type ConnectionConfig, type AbortOptions } from "@/lib/types";
import { FEDERATED_QUERY_TIMEOUT } from "@/config";
import { timeout } from "@/lib/promise";
import { ident } from "@/lib/database/query";
import { bindAbort, QueryCancelledError, type DBClient } from "../pool/pools-helper";
import { acquireFileInstance } from "./pool";

export class DuckdbFileClient implements DBClient {
  constructor(private readonly conn: ConnectionConfig) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    using lease = await acquireFileInstance(this.conn, opts);
    const session = await lease.instance.connect();
    const signal = timeout.signal(opts.signal, FEDERATED_QUERY_TIMEOUT);
    let detach = () => {};
    try {
      detach = bindAbort(signal, () => {
        try {
          session.interrupt();
        } catch {}
      });
      await session.run(`USE ${ident(this.conn.name, "duckdb")}.${ident(sqlSchema(this.conn, null), "duckdb")}`);
      if (signal.aborted) throw new QueryCancelledError();
      const reader = await session.runAndReadAll(sql, params as DuckDBValue[] | undefined).catch((e: unknown) => {
        if (opts.signal.aborted) throw new QueryCancelledError();
        if (signal.aborted) throw new Error(`Query on "${this.conn.name}" timed out`);
        throw e;
      });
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
