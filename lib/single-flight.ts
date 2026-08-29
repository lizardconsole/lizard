/**
 * Collapses concurrent identical work onto one execution.
 *
 * The cache in lib/query-cache.ts only helps once a result exists. A cold
 * dashboard load is the opposite case: every panel and variable control fires
 * at the same instant, so N identical queries all miss the cache and all run.
 * Keyed by the same content hash the cache uses, this makes them one query
 * with N waiters — across users too, not just across one page.
 *
 * Aborts are refcounted rather than forwarded. A waiter that gives up rejects
 * immediately, but the shared execution is only cancelled once the LAST waiter
 * has gone: otherwise the first person to navigate away would cancel a query
 * everyone else is still waiting on.
 */
interface Flight<T> {
  promise: Promise<T>;
  controller: AbortController;
  waiters: number;
  settled: boolean;
}

export class SingleFlight<T> {
  readonly #flights = new Map<string, Flight<T>>();

  get pending(): number {
    return this.#flights.size;
  }

  async run(key: string, signal: AbortSignal, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (signal.aborted) throw signal.reason ?? new Error("Aborted");
    let flight = this.#flights.get(key);
    if (!flight) {
      const controller = new AbortController();
      const created: Flight<T> = {
        promise: undefined as unknown as Promise<T>,
        controller,
        waiters: 0,
        settled: false,
      };
      // Settled or not, the key must go before any waiter resumes, so a
      // retry after a failure starts a fresh flight instead of re-awaiting
      // the rejected one.
      created.promise = (async () => fn(controller.signal))().finally(() => {
        created.settled = true;
        if (this.#flights.get(key) === created) this.#flights.delete(key);
      });
      // Marks the shared promise as handled so a rejection can't surface as
      // unhandled when every waiter has already left via abort. Real waiters
      // still see the rejection through their own await below.
      created.promise.catch(() => {});
      this.#flights.set(key, created);
      flight = created;
    }

    const joined = flight;
    joined.waiters++;
    const { promise: abandoned, reject } = Promise.withResolvers<never>();
    const onAbort = () => reject(signal.reason ?? new Error("Aborted"));
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      return await Promise.race([joined.promise, abandoned]);
    } finally {
      signal.removeEventListener("abort", onAbort);
      joined.waiters--;
      // Only when everyone abandoned it before it finished — aborting a
      // settled flight would fire abort handlers on completed work.
      if (joined.waiters === 0 && !joined.settled) joined.controller.abort();
      // A rejected `abandoned` race loser would otherwise surface as an
      // unhandled rejection once every waiter has moved on.
      abandoned.catch(() => {});
    }
  }
}
