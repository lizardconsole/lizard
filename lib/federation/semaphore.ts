// A tiny counting semaphore for bounding fleet-wide concurrency of work that
// isn't per-item (mapWithConcurrency in lib/concurrency.ts) but per *caller*
// across unrelated requests — e.g. capping how many federated DuckDB queries
// may be attaching/running at once process-wide, since each one opens
// connections outside any per-connection pool's own cap (see
// lib/federation/duckdb.ts).
export class Semaphore {
  private available: number;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly max: number) {
    this.available = max;
  }

  // `signal` lets a queued (not yet granted) caller give up instead of
  // riding to the front of the queue and burning a permit on work nobody
  // wants anymore — see lib/federation/duckdb.ts's runFederated.
  async acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) throw new Error("Aborted while waiting for a permit");
    if (this.available > 0) {
      this.available--;
      return () => this.release();
    }
    return new Promise<() => void>((resolve, reject) => {
      const grant = () => {
        this.available--;
        signal.removeEventListener("abort", onAbort);
        resolve(() => this.release());
      };
      const onAbort = () => {
        const i = this.queue.indexOf(grant);
        if (i === -1) return; // already granted
        this.queue.splice(i, 1);
        reject(new Error("Aborted while waiting for a permit"));
      };
      this.queue.push(grant);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private release(): void {
    this.available++;
    const next = this.queue.shift();
    if (next) next();
  }
}
