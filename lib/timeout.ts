/**
 * Timeout helpers for work that has no cancellation of its own.
 *
 * Nothing here actually stops the underlying operation — a database driver
 * that doesn't expose mid-query cancellation keeps going regardless. What
 * these bound is how long a *caller* waits, which is the thing that decides
 * whether one slow dependency stalls a request.
 */

/** Thrown when `withTimeout` gives up, so callers can tell it from a genuine failure. */
export class TimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(message: string, timeoutMs: number) {
    super(message);
    this.name = "TimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Rejects with a {@link TimeoutError} if `work` hasn't settled within `ms`.
 *
 * The timer is always cleared, whichever way the race settles: left running,
 * every call would hold the event loop open for the full timeout even after
 * the work finished immediately — which for a fan-out across a large
 * connection registry means thousands of live timers.
 *
 * `work` is a promise rather than a factory because the caller has usually
 * already started it. A late rejection from `work` after the timeout has
 * fired is harmless: Promise.race subscribes to it, so it never surfaces as
 * an unhandled rejection.
 *
 * This deliberately doesn't clean up whatever `work` produces if it lands
 * late. Where that matters — a pooled connection that would leak out of the
 * pool's limited count — the caller needs its own handling; see
 * acquireWithTimeout in app/api/database/postgres/pool.ts, which releases a
 * connection that arrives after its deadline.
 */
export function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message, ms)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer)) as Promise<T>;
}
