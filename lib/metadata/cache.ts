// Caching primitives for the metadata store (lib/metadata/store.ts and
// lib/auth/store.ts, which share one SQLite handle).
//
// Two distinct problems, two shapes — neither is an LRU, deliberately:
//
//  - `createStatementCache` memoizes compiled SQL. node:sqlite recompiles on
//    every `prepare()` call, which measured ~4x the cost of running a small
//    indexed query (7.7µs vs 1.8µs). The SQL strings are literals, so the key
//    space is finite and no eviction policy is needed.
//  - `memo` caches a query result that is read many times per request and
//    written only by an admin action — the connection registry, the override
//    tables. Keys come from a bounded set the app controls, so again there is
//    nothing to evict.
//
// Both are safe *because* invalidation is precise rather than time-based: the
// metadata DB is this process's own file and every mutation goes through the
// store modules, so a cache can't silently diverge from disk. That's the same
// single-process assumption the rest of the app already makes (see
// lib/query-cache.ts). Anything backed by a *remote* database, or keyed by
// user input, wants an LRU with a TTL instead — see lib/introspect/catalog.ts.
import type { DatabaseSync, StatementSync } from "node:sqlite";

export interface StatementCache {
  /** A compiled statement for `sql`, reused across calls. */
  prepared(sql: string): StatementSync;
  /** Drops every compiled statement — required after migrations rewrite tables. */
  clear(): void;
}

/**
 * `getDb` is called lazily so the cache can be constructed at module load,
 * before the database file is opened.
 */
export function createStatementCache(getDb: () => DatabaseSync): StatementCache {
  const statements = new Map<string, StatementSync>();
  return {
    prepared(sql) {
      let s = statements.get(sql);
      if (!s) {
        s = getDb().prepare(sql);
        statements.set(sql, s);
      }
      return s;
    },
    clear() {
      statements.clear();
    },
  };
}

/**
 * A getter for the cached value, with `.invalidate()` hanging off it — so a
 * call site reads as an ordinary accessor (`listConnections()`), not as cache
 * plumbing.
 *
 * `A` is the loader's argument list, which the value is cached per.
 * `invalidate()` with no arguments drops every entry; passing the same
 * arguments used to load drops just that one.
 */
export interface Memo<T, A extends unknown[] = []> {
  (...args: A): T;
  invalidate(...args: [] | A): void;
}

// Every memo built here, so a single reset can clear them all (tests,
// migrations) without each one having to be wired up by hand.
const allMemos: { invalidate(): void }[] = [];

// Arguments are scalars (ids, schema/table names), so the common single-string
// case skips serialization entirely; anything else falls back to JSON. Arity is
// fixed per memo, so the two forms can't collide within one cache.
function keyOf(args: unknown[]): string {
  if (args.length === 0) return "";
  if (args.length === 1 && typeof args[0] === "string") return args[0];
  return JSON.stringify(args);
}

/**
 * A lazily-loaded value cached until explicitly invalidated, keyed by the
 * loader's arguments:
 *
 *     const listSettings = memo(() => query())                       // one value
 *     const overridesFor = memo((connId: string) => query(connId))   // one per id
 *     const prefsFor = memo((u: string, t: string) => query(u, t))   // one per pair
 *
 * Keys must come from a bounded set the application controls (a connection id,
 * not a search term or a row value) — there is no eviction, by design, since
 * the point is to keep every entry warm. Anything keyed by user input wants an
 * LRU with a TTL instead.
 *
 * The cached value is returned by reference, not copied — copying rows on every
 * read is the cost this exists to avoid — so **callers must treat it as
 * read-only**. Derive with `.filter()`/`.map()` rather than mutating in place.
 */
export function memo<T, A extends unknown[] = []>(load: (...args: A) => T): Memo<T, A> {
  const values = new Map<string, T>();
  const get = ((...args: A) => {
    const key = keyOf(args);
    // `has`, not a truthy check: a legitimately empty result is still a hit and
    // must not re-query on every call.
    if (!values.has(key)) values.set(key, load(...args));
    return values.get(key) as T;
  }) as Memo<T, A>;
  get.invalidate = (...args: unknown[]) => {
    if (args.length === 0) values.clear();
    else values.delete(keyOf(args));
  };
  allMemos.push(get);
  return get;
}

/** Invalidates every memo created by `memo()`. */
export function invalidateAllMemos(): void {
  for (const m of allMemos) m.invalidate();
}
