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
      created.promise = (async () => fn(controller.signal))().finally(() => {
        created.settled = true;
        if (this.#flights.get(key) === created) this.#flights.delete(key);
      });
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
      if (joined.waiters === 0 && !joined.settled) {
        joined.controller.abort();
        if (this.#flights.get(key) === joined) this.#flights.delete(key);
      }
      abandoned.catch(() => {});
    }
  }
}
