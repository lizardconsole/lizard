// A pool cache that forgets pools nobody has used for a while.
//
// Every engine keeps a `Map<poolKey, Pool>` that only ever shrank when a
// connection was edited or deleted. At a database per microservice that's one
// entry per (connection, role) forever — thousands of live Pool objects, each
// with its own event handlers and reconnect timers, most of them for a
// connection someone opened once. The drivers' own `idleTimeoutMillis` reaps
// idle *sockets*, but nothing ever reaped the pool itself.
//
// Sweeping happens on access rather than on a timer: the count only grows when
// something is being used, so that's exactly when it's worth checking, and it
// avoids a `setInterval` holding the process (and firing in tests).

export interface PoolRegistryOptions<T> {
  /** Evict a pool untouched for this long. */
  idleMs: number;
  /** Close the underlying pool. Failures are swallowed — it's already gone. */
  dispose: (value: T) => void;
}

interface Entry<T> {
  value: T;
  lastUsedAt: number;
}

export class PoolRegistry<T> {
  #entries = new Map<string, Entry<T>>();
  #idleMs: number;
  #dispose: (value: T) => void;

  constructor({ idleMs, dispose }: PoolRegistryOptions<T>) {
    this.#idleMs = idleMs;
    this.#dispose = dispose;
  }

  /** The pool for `key`, marking it as used. Sweeps first, so a stale entry is never returned. */
  get(key: string): T | undefined {
    this.sweep();
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    entry.lastUsedAt = Date.now();
    return entry.value;
  }

  set(key: string, value: T): void {
    this.#entries.set(key, { value, lastUsedAt: Date.now() });
  }

  /** Drops and closes one pool — a connection was edited or deleted. */
  delete(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#safeDispose(entry.value);
  }

  /** Closes everything. For shutdown and tests. */
  clear(): void {
    for (const entry of this.#entries.values()) this.#safeDispose(entry.value);
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }

  // For callers whose keys aren't enumerable in advance (e.g. a pool keyed
  // by connectionId:timezone, where the set of timezones in use isn't known
  // up front) and need to find-and-delete by a key prefix — see
  // pool/mongo-duckdb.ts's closePools. Postgres/mysql's own closePools don't
  // need this: their keys are just connectionId:role for a fixed, known set
  // of roles.
  keys(): IterableIterator<string> {
    return this.#entries.keys();
  }

  /**
   * Closes pools untouched for longer than `idleMs`.
   *
   * Safe to call while a pool is checked out: closing asks the driver to drain,
   * and any client already handed to a caller finishes its query and releases
   * normally. The next `get` for that key simply builds a fresh pool.
   */
  sweep(now = Date.now()): void {
    for (const [key, entry] of this.#entries) {
      if (now - entry.lastUsedAt <= this.#idleMs) continue;
      this.#entries.delete(key);
      this.#safeDispose(entry.value);
    }
  }

  #safeDispose(value: T): void {
    try {
      this.#dispose(value);
    } catch {
      /* already closed, or closing threw — nothing left to do about it */
    }
  }
}
