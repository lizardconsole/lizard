// Buffer high-frequency writes and commit them in groups.
//
// The motivating case is the audit log: node:sqlite is *synchronous*, so every
// autocommit insert blocks the event loop for the whole request — measured at
// 40.4µs each versus 3.3µs when batched 50 to a transaction, because the cost
// is the per-commit fsync rather than the insert. Anything else that writes
// once per request can use this the same way.
//
// The trade-off is inherent to buffering: items still in memory are lost if the
// process dies uncleanly. It's bounded two ways — by `size`, and by
// `intervalMs` — and graceful shutdowns flush, but a caller that cannot lose
// anything at all should pass `size: 1`, which writes through immediately.

export interface Batcher<T> {
  /** Queue an item. Flushes automatically on the size or time threshold. */
  add(item: T): void;
  /** Write everything queued right now. Safe to call when nothing is pending. */
  flush(): void;
  /** How many items are waiting — for tests and diagnostics. */
  readonly pending: number;
}

export interface BatcherOptions<T> {
  /** Flush once this many items are queued. `1` disables buffering entirely. */
  size: number;
  /** Flush this long after the first item of a batch is queued. */
  intervalMs: number;
  /** Writes one batch. Called with at least one item, never concurrently. */
  flush: (items: T[]) => void;
  /** Reports a failing flush. The batch is dropped either way — see below. */
  onError?: (error: unknown, items: T[]) => void;
}

export function createBatcher<T>(opts: BatcherOptions<T>): Batcher<T> {
  const { size, intervalMs, flush: write, onError } = opts;
  const queue: T[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hooksRegistered = false;

  function run(items: T[]): void {
    try {
      write(items);
    } catch (e) {
      // Deliberately not requeued: a batch that fails to write is usually going
      // to keep failing, and retrying it forever would stall every item behind
      // it and grow the queue without bound. Surfacing beats blocking.
      onError?.(e, items);
    }
  }

  function flush(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0) return;
    // Detached before writing, so a throw can't leave the same items queued.
    run(queue.splice(0, queue.length));
  }

  // Buffered items live only in memory, so a clean shutdown has to write them
  // out. Registered on first use rather than at import: loading this module
  // should not attach process listeners on its own.
  //
  // Deliberately *not* SIGINT/SIGTERM. Installing a listener for those removes
  // Node's default termination behaviour, so a library quietly registering one
  // would stop Ctrl-C from exiting and leave the host app responsible for an
  // exit it never asked to own. `exit` covers every clean shutdown and only
  // accepts synchronous work — which is exactly what a flush is here. A process
  // killed outright still loses the buffer; that's the documented trade-off,
  // bounded by `intervalMs`.
  function registerExitHooks(): void {
    if (hooksRegistered) return;
    hooksRegistered = true;
    process.on("beforeExit", flush);
    process.on("exit", flush);
  }

  return {
    add(item: T): void {
      if (size <= 1) {
        run([item]);
        return;
      }
      queue.push(item);
      registerExitHooks();
      if (queue.length >= size) {
        flush();
      } else if (!timer) {
        timer = setTimeout(flush, intervalMs);
        // Never hold the process open just to write a buffered item — the exit
        // hooks above cover shutdown.
        timer.unref?.();
      }
    },
    flush,
    get pending() {
      return queue.length;
    },
  };
}
