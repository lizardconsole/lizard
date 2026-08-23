import type { AbortOptions } from "@/lib/types";

export const NEVER_ABORTED: AbortSignal = new AbortController().signal;

export class TimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(message: string, timeoutMs: number) {
    super(message);
    this.name = "TimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

// `opts` is optional here — unlike getClient/DbClient.query, a forgotten
// signal just means one less way to cut this short; `ms` still kills it.
export function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  message: string,
  opts: Partial<AbortOptions> = {},
): Promise<T> {
  const deadline = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  const cleanup = new AbortController();
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(deadlineError(deadline.reason, message, ms));
    if (deadline.aborted) return fail();
    deadline.addEventListener("abort", fail, { once: true, signal: cleanup.signal });
  });
  return Promise.race([work, aborted]).finally(() => cleanup.abort()) as Promise<T>;
}

function deadlineError(reason: unknown, message: string, ms: number): Error {
  if (reason instanceof DOMException && reason.name === "TimeoutError") return new TimeoutError(message, ms);
  return reason instanceof Error ? reason : new Error(String(reason));
}
