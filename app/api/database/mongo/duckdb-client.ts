// A DbClient (see ../pool/pools-helper) for Mongo connections, giving
// getClient (../index.ts) a client to hand back for mongo the same way it
// does for postgres/mysql — backed by a pooled duckdb instance
// (./duckdb-pool.ts) rather than a native mongo driver, since mongo itself
// has no SQL. Read-only: see index.ts's getClient for why there's no write
// variant.
//
// crud.ts and global-search.ts still branch around conn.engine === "mongo"
// before ever calling getClient, routing to the real mongo driver
// (mongo/data.ts) instead — this class is for callers that specifically want
// SQL access to a mongo connection (currently the AI planning agent's
// exploration tools).
//
// Every query still goes through the SQL Guard here, same as any other
// executed SQL in the app — the guard, not the caller, is the security
// boundary (see app/api/ai/index.ts's header comment).
import { type DuckDBValue } from "@duckdb/node-api";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import { guardSql, MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS } from "@/config";
import { withTimeout } from "@/lib/timeout";
import { getPooledMongoDuckDBInstance } from "./duckdb-pool";
import { bindAbort, QueryCancelledError, type DbClient } from "../pool/pools-helper";

export class MongoDuckdbClient implements DbClient {
  // timezone is a constructor arg, not resolved per-query, so it matches
  // getClient's own contract (every caller resolves it once via
  // requestTimezone() before reaching here — see index.ts's header comment)
  // and so it lines up with what the pool is actually keyed by (see
  // duckdb-pool.ts) — resolving it fresh per query here could silently drift
  // from the timezone the caller thinks this client is using.
  constructor(
    private readonly conn: ConnectionConfig,
    private readonly timezone: string,
  ) {}

  // Table refs need no special casing: the pooled instance's USE (see
  // duckdb-pool.ts) pins both catalog and default schema, so a plain
  // "schema"."table" resolves the same way it would for postgres.
  async query(sql: string, params: unknown[] | undefined, opts: AbortOptions) {
    if (opts.signal.aborted) throw new QueryCancelledError();
    const { wrappedSql } = guardSql(sql, "duckdb");
    // Bounded and cancellable: a cold ATTACH (a real network round-trip to
    // the mongo host) can hang, and without this the caller's signal and
    // FEDERATED_QUERY_TIMEOUT_MS wouldn't apply until acquire is already
    // done — see duckdb-pool.ts's getPooledMongoDuckDBInstance. withTimeout
    // doesn't stop the underlying attach if it wins the race, only how long
    // this call waits for it — a slow attach that lands late still finishes
    // filling the pool for the next caller.
    const instance = await withTimeout(
      getPooledMongoDuckDBInstance(this.conn, this.timezone),
      FEDERATED_QUERY_TIMEOUT_MS,
      `Timed out attaching mongo connection "${this.conn.name}"`,
      { signal: opts.signal },
    );
    const session = await instance.connect();
    try {
      // One combined signal for both "the caller gave up" and "this query
      // ran too long" — bindAbort throws immediately if it's already
      // tripped, and either firing later interrupts this session only (not
      // the pooled instance, which other queries may be using). A fresh
      // budget from here: the acquire above has its own timeout via
      // withTimeout, so a slow attach doesn't eat into the time this query
      // gets to actually run.
      const deadline = AbortSignal.timeout(FEDERATED_QUERY_TIMEOUT_MS);
      const signal = AbortSignal.any([opts.signal, deadline]);
      const detach = bindAbort(signal, () => {
        try {
          session.interrupt();
        } catch {
          /* already finished */
        }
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

  release() {
    // Nothing checked out per query beyond the cheap session above — the
    // pooled instance stays cached in duckdb-pool.ts.
  }

  [Symbol.dispose]() {
    this.release();
  }

  cancel() {
    // No persistent handle to interrupt out of band; callers cancel an
    // in-flight query the same way every other caller of this class does —
    // by passing an AbortSignal to query() itself.
  }

  async beginTransaction() {
    // Federated (duckdb) queries are inherently single-statement and
    // read-only — see lib/federation/duckdb.ts's header comment, which
    // applies equally here.
  }

  async commit() {}
  async rollback() {}
}
