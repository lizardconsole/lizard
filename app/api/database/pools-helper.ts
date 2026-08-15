// Pool-key format and per-client plumbing shared by every relational engine's
// pool/client (postgres/pool.ts, mysql/pool.ts). Kept in its own file,
// separate from pools.ts's closePools orchestrator, so those engine files
// depend only downward on this — pools.ts depends on them, not the other way
// around, so there's no import cycle to reason about. Mongo has no pooled
// DbClient of this shape (see mongo/client.ts's getMongoDb), so it isn't part
// of this contract.
import { logQuery, type QueryLogContext } from "@/lib/logger";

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

export interface DbClient {
  /**
   * `signal` aborts *this* query by destroying the connection — the only
   * thing that actually stops an unindexed scan once nobody is waiting on it.
   * Bound here rather than by callers registering their own abort listener:
   * cancel() is our abstraction over two different driver mechanisms, and it
   * shouldn't leak to every call site that could forget it.
   */
  query(
    sql: string,
    params?: unknown[],
    opts?: { signal?: AbortSignal },
  ): Promise<{
    rows: Record<string, any>[];
    rowCount: number;
    fields: { name: string; dataTypeID?: number; columnType?: number }[];
    insertId?: number;
  }>;
  release(): void;
  // Abandons whatever query is currently in flight on this connection by
  // destroying the underlying socket rather than gracefully finishing it —
  // for a manual Stop button. The driver's pending query promise rejects as
  // a result; callers should expect that instead of a normal result/error.
  // Mutually exclusive with release(): whichever fires first wins, so a
  // caller can always call release() in a `finally` without double-releasing.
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

// pool.connect()/pool.getConnection() had no bound at all: a connection that
// looks idle to the pool but is actually dead on the wire (dropped by a
// firewall/LB, killed server-side) would hang here forever with nothing
// logged, since instrument() only starts timing once a connection is already
// in hand. If the acquire eventually does resolve after we've timed out,
// release it immediately instead of leaking it out of the pool's limited
// connection count.
export function acquireWithTimeout<T extends { release: () => void }>(
  acquire: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(message));
    }, ms);
    acquire.then(
      (conn) => {
        clearTimeout(timer);
        if (timedOut) {
          conn.release();
        } else {
          resolve(conn);
        }
      },
      (err) => {
        clearTimeout(timer);
        if (!timedOut) reject(err);
      },
    );
  });
}

// The zone a pooled backend is currently set to, stamped on the client object
// the pool hands back so it survives release/reuse. Pools stay keyed by
// connection+role: keying them by timezone as well would multiply an already
// unbounded registry by the number of zones in use, which at a database per
// microservice is thousands of extra pools for a setting that changes rarely.
export const CLIENT_TIMEZONE = Symbol("lizard.timezone");

export type TimezoneStamped = { [CLIENT_TIMEZONE]?: string };
