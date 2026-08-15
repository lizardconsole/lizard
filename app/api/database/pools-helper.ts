// Pool-key format and per-client plumbing shared by every relational engine's
// pool/client (postgres/pool.ts, mysql/pool.ts). Kept in its own file,
// separate from pools.ts's closePools orchestrator, so those engine files
// depend only downward on this — pools.ts depends on them, not the other way
// around, so there's no import cycle to reason about. Mongo has no pooled
// DbClient of this shape (see mongo/client.ts's getMongoDb), so it isn't part
// of this contract.
import { logQuery, type QueryLogContext } from "@/lib/logger";
import { withTimeout } from "@/lib/timeout";
import type { ConnectionConfig } from "@/lib/types";

// Each connection row is a single physical database, so its id plus role is
// a stable, sufficient identity for a pool — no need to fingerprint
// host/port/database/credentials into the key. Editing a connection's
// host/port/database/credentials doesn't need a new key to pick up the
// change: the connections API closes the pool under this key on update (see
// pools.ts's closePools), so the next lookup just recreates it with the new
// config.
export type Role = "read" | "write";

export function poolKey(connectionId: string, role: Role): string {
  return `${connectionId}:${role}`;
}

// The write role falls back to the read credentials when a connection defines
// only one account — kept here because the pools, and now the cancel path, all
// need the identical resolution and a divergence would mean cancelling as the
// wrong user (which Postgres rejects outright).
export function roleCredentials(
  conn: Pick<ConnectionConfig, "readUser" | "readPassword" | "writeUser" | "writePassword">,
  role: Role,
): { user: string; password: string } {
  if (role === "read") return { user: conn.readUser, password: conn.readPassword };
  return {
    user: conn.writeUser || conn.readUser,
    password: conn.writePassword ?? conn.readPassword,
  };
}

// The uniform shape getPostgresClient/getMysqlClient hand back, so every
// caller (crud.ts, execute.ts, global-search.ts, …) can stay engine-agnostic.
// Registers `onAbort` for the life of one query. Returns the detach function
// so a completed query doesn't leave a listener on a long-lived request signal.
export function bindAbort(signal: AbortSignal | undefined, onAbort: () => void): () => void {
  if (!signal) return () => {};
  // Throws rather than firing onAbort: there is no in-flight query to cancel
  // yet, and the previous version fell through to issue the statement anyway —
  // on a connection onAbort had just torn down, leaving the caller's
  // `finally { release() }` a silent no-op.
  if (signal.aborted) throw new QueryCancelledError();
  signal.addEventListener("abort", onAbort);
  return () => signal.removeEventListener("abort", onAbort);
}

// Distinguishable from a driver error so callers can tell "the client left"
// apart from "the database rejected this".
export class QueryCancelledError extends Error {
  constructor(message = "Query cancelled") {
    super(message);
    this.name = "QueryCancelledError";
  }
}

// release() and cancel()'s fallback both dispose the connection, and whichever
// gets there first has to win — that's what lets every call site keep a plain
// `finally { client.release() }`. Double-disposal does not throw: it silently
// corrupts pool accounting and resurfaces much later as acquire timeouts on the
// 5-connection MySQL pool.
export function once(): (fn: () => void) => void {
  let done = false;
  return (fn) => {
    if (done) return;
    done = true;
    fn();
  };
}

// The one shape a signal travels in across this layer, so acquiring a client
// and running a statement read the same at the call site. Optional here, unlike
// crud.ts's QueryOptions, because several callers (the AI tools, lib/execute)
// have no request to hang one off.
export interface AbortOptions {
  signal?: AbortSignal;
}

export interface DbClient {
  /**
   * `signal` cancels *this* statement through cancel() below — the only thing
   * that actually stops an unindexed scan once nobody is waiting on it. Bound
   * here rather than by callers registering their own abort listener: cancel()
   * is our abstraction over two different driver mechanisms, and it shouldn't
   * leak to every call site that could forget it.
   *
   * Pass it per statement, not once per client. cancel() acts only on a query
   * that is in flight, so a caller holding one listener across several
   * statements silently drops an abort that lands between them.
   *
   * Rejects with QueryCancelledError, without issuing anything, when `signal`
   * is already aborted.
   */
  query(
    sql: string,
    params?: unknown[],
    opts?: AbortOptions,
  ): Promise<{
    rows: Record<string, any>[];
    rowCount: number;
    fields: { name: string; dataTypeID?: number; columnType?: number }[];
    insertId?: number;
  }>;
  release(): void;
  /**
   * Asks the server to abort whatever query is in flight on this connection,
   * out of band — `pg_cancel_backend` / `KILL QUERY` issued on a *different*
   * connection. The pending query promise rejects as a result; callers should
   * expect that instead of a normal result/error.
   *
   * Fire-and-forget, and deliberately NOT a release: the connection stays the
   * caller's, and their existing `finally { release() }` returns it to the pool
   * once the cancelled query rejects. Releasing here as well would double-
   * release. Only the fallback path (no backend id, or the cancel request
   * itself failed) disposes the connection, and it shares release()'s one-shot
   * latch so the two can never both fire.
   */
  cancel(): void;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

// Every statement this app runs against a target database goes through
// DbClient.query, so timing/tracing belongs here rather than at each call
// site. See lib/logger.ts for the env switches.
export function instrument(client: DbClient, ctx: QueryLogContext): DbClient {
  return {
    ...client,
    // Rest-and-spread, not named parameters. Naming them is how this wrapper
    // came to drop `opts` — and with it every `{ signal }` in the app — with no
    // type error, since a 2-parameter function is assignable to the 3-parameter
    // signature. Forwarding what it was given makes that unrepeatable.
    async query(...args: Parameters<DbClient["query"]>) {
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

// Why this exists differs by engine, and the timeout is the lesser half of it.
//
// mysql2 does not bound waiting *in* the acquire queue at all: connectTimeout
// covers establishing a new connection and queueLimit only rejects once the
// queue is full, so a caller queued behind `connectionLimit` busy connections
// waits indefinitely for one to be released. pg does bound it itself, via
// connectionTimeoutMillis (pg-pool's own pending-queue timer), which the pool
// already sets — so on Postgres `ms` mostly races a deadline pg would hit
// anyway, and only the clearer message differs.
//
// `signal` is the part neither driver can do: pool.connect()/getConnection()
// take a callback and nothing else, so a request that has already been
// abandoned cannot stop waiting for a connection without this wrapper.
//
// Whatever the reason for giving up, the acquire is still in flight and will
// still land — releasing it on arrival is what keeps it from leaking out of the
// pool's limited connection count.
export function acquireWithTimeout<T extends { release: () => void }>(
  acquire: Promise<T>,
  ms: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  let abandoned = false;
  const tracked = acquire.then((conn) => {
    if (abandoned) conn.release();
    return conn;
  });
  return withTimeout(tracked, ms, message, signal).catch((e) => {
    abandoned = true;
    throw e;
  });
}

// The zone a pooled backend is currently set to, stamped on the client object
// the pool hands back so it survives release/reuse. Pools stay keyed by
// connection+role: keying them by timezone as well would multiply an already
// unbounded registry by the number of zones in use, which at a database per
// microservice is thousands of extra pools for a setting that changes rarely.
export const CLIENT_TIMEZONE = Symbol("lizard.timezone");

export type TimezoneStamped = { [CLIENT_TIMEZONE]?: string };
