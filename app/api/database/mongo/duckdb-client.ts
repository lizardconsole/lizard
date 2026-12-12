import type { DuckDBConnection } from "@duckdb/node-api";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import { guardSql, MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS } from "@/config";
import { withTimeout } from "@/lib/timeout";
import { getDriver } from "@/app/api/database/registry";
import { quoteIdentifier } from "@/lib/utils";
import { DUCKDB_TARGET, assertAllowedOnServer, openServerSession, readAll } from "@/lib/federation/duckdb-runtime";
import { attachConnections } from "@/lib/federation/duckdb";
import { getPooledMongoDuckDBInstance } from "./duckdb-pool";
import { bindAbort, QueryCancelledError, type DBClient } from "../pool/pools-helper";

type InterruptQuery = () => void;

export class MongoDuckdbClient implements DBClient {
  constructor(private readonly conn: ConnectionConfig) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    const { wrappedSql } = guardSql(sql, "duckdb");

    if (DUCKDB_TARGET.kind === "server") {
      using server = await openServerSession(DUCKDB_TARGET, opts.signal);
      const label = `mongo connection "${this.conn.name}"`;
      await server.bounded(attachConnections(server.conn, [this.conn], true, opts), opts.signal, `Timed out attaching ${label}`);
      await server.bounded(assertAllowedOnServer(server.conn, wrappedSql, [this.conn.name]), opts.signal, `Timed out checking the query`);
      return await server.bounded(
        this.run(server.conn, server.interrupt, wrappedSql, params, opts.signal, true),
        opts.signal,
        `Query on ${label} timed out`,
      );
    }

    const instance = await withTimeout(
      getPooledMongoDuckDBInstance(this.conn),
      FEDERATED_QUERY_TIMEOUT_MS,
      `Timed out attaching mongo connection "${this.conn.name}"`,
      { signal: opts.signal },
    );
    const session = await instance.connect();
    try {
      return await this.run(session, () => session.interrupt(), wrappedSql, params, opts.signal, false);
    } finally {
      session.disconnectSync();
    }
  }

  private async run(
    session: DuckDBConnection,
    interrupt: InterruptQuery,
    wrappedSql: string,
    params: unknown[] | undefined,
    outer: AbortSignal,
    remote: boolean,
  ) {
    const schema = getDriver(this.conn.engine).defaultSchema(this.conn);
    const signal = AbortSignal.any([outer, AbortSignal.timeout(FEDERATED_QUERY_TIMEOUT_MS)]);
    const detach = bindAbort(signal, () => {
      try {
        interrupt();
      } catch {}
    });
    try {
      await session.run(`USE ${quoteIdentifier(this.conn.name)}.${quoteIdentifier(schema)}`);
      if (signal.aborted) throw new QueryCancelledError();
      const reader = await readAll(session, wrappedSql, params, remote);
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
