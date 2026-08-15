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
 * Rejects with a {@link TimeoutError} if `work` hasn't settled within `ms`, or
 * with `signal`'s own reason if the caller aborts first.
 *
 * `AbortSignal.timeout()` rather than a raw setTimeout: its timer doesn't keep
 * the event loop alive, so a fan-out across a large connection registry can't
 * leave thousands of live timers holding the process open after the work
 * already finished. The abort listener is removed on settle — via
 * addEventListener's own `signal` option — which matters when the caller passes
 * a long-lived request signal that would otherwise accumulate one listener per
 * query.
 *
 * `work` is a promise rather than a factory because the caller has usually
 * already started it. A late rejection from `work` after the deadline has
 * fired is harmless: Promise.race subscribes to it, so it never surfaces as
 * an unhandled rejection.
 *
 * This deliberately doesn't clean up whatever `work` produces if it lands
 * late. Where that matters — a pooled connection that would leak out of the
 * pool's limited count — the caller needs its own handling; see
 * acquireWithTimeout in app/api/database/pools-helper.ts, which releases a
 * connection that arrives after its deadline.
 */
export function withTimeout<T>(work: Promise<T>, ms: number, message: string, signal?: AbortSignal): Promise<T> {
  const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  const cleanup = new AbortController();
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(deadlineError(deadline.reason, message, ms));
    if (deadline.aborted) return fail();
    deadline.addEventListener("abort", fail, { once: true, signal: cleanup.signal });
  });
  return Promise.race([work, aborted]).finally(() => cleanup.abort()) as Promise<T>;
}

// AbortSignal.timeout() aborts with a TimeoutError DOMException; AbortSignal.any
// forwards whichever reason fired first, so anything else is the caller's own
// abort and should surface as-is rather than being reported as a timeout.
function deadlineError(reason: unknown, message: string, ms: number): Error {
  if (reason instanceof DOMException && reason.name === "TimeoutError") return new TimeoutError(message, ms);
  return reason instanceof Error ? reason : new Error(String(reason));
}
