import type { DuckDBConnection } from "@duckdb/node-api";
import { sqlSchema, type ConnectionConfig, type AbortOptions } from "@/lib/types";
import { guardSql, MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT } from "@/config";
import { timeout } from "@/lib/promise";
import { ident } from "@/lib/database/query";
import { interruptOnAbort } from "@/lib/database/duckdb/session";
import { DUCKDB_TARGET, assertAllowedOnServer, openServerSession, readAll } from "@/lib/federation/duckdb-runtime";
import { attachConnections } from "@/lib/federation/duckdb";
import { acquireMongoDuckDBInstance } from "./duckdb-pool";
import { QueryCancelledError, type DBClient } from "../pool/pools-helper";

export class MongoDuckdbClient implements DBClient {
  constructor(private readonly conn: ConnectionConfig) {}

  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    const { wrappedSql } = guardSql(sql, "duckdb");

    if (DUCKDB_TARGET.kind === "server") {
      using server = await openServerSession(DUCKDB_TARGET, opts.signal);
      const label = `mongo connection "${this.conn.name}"`;
      const { signal } = opts;
      await server.bounded(attachConnections(server.conn, [this.conn], true, opts), { signal, message: `Timed out attaching ${label}` });
      await server.bounded(assertAllowedOnServer(server.conn, wrappedSql, [this.conn.name]), {
        signal,
        message: "Timed out checking the query",
      });
      return await server.bounded(this.run(server.conn, wrappedSql, params, signal, true), {
        signal,
        message: `Query on ${label} timed out`,
      });
    }

    using lease = await timeout(acquireMongoDuckDBInstance(this.conn), FEDERATED_QUERY_TIMEOUT, {
      message: `Timed out attaching mongo connection "${this.conn.name}"`,
      signal: opts.signal,
    });
    const session = await lease.instance.connect();
    try {
      const signal = timeout.signal(opts.signal, FEDERATED_QUERY_TIMEOUT);
      using _interrupt = interruptOnAbort(session, signal);
      return await this.run(session, wrappedSql, params, signal, false);
    } finally {
      session.disconnectSync();
    }
  }

  private async run(session: DuckDBConnection, wrappedSql: string, params: unknown[] | undefined, signal: AbortSignal, remote: boolean) {
    const schema = sqlSchema(this.conn, null);
    await session.run(`USE ${ident(this.conn.name, "duckdb")}.${ident(schema, "duckdb")}`);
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
