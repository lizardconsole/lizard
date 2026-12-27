import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { AbortOptions } from "@/lib/types";
import { FEDERATED_QUERY_TIMEOUT } from "@/config";
import { timeout } from "@/lib/promise";

interface Interruptible {
  interrupt(): void;
}

const INTERRUPT_RETRY_INTERVAL = 100;

export function interruptOnAbort(target: Interruptible, signal: AbortSignal): Disposable {
  let retry: NodeJS.Timeout | undefined;

  function interrupt() {
    try {
      target.interrupt();
    } catch {}
  }

  function start() {
    interrupt();
    retry = setInterval(interrupt, INTERRUPT_RETRY_INTERVAL);
  }

  if (signal.aborted) start();
  else signal.addEventListener("abort", start, { once: true });

  return {
    [Symbol.dispose]() {
      signal.removeEventListener("abort", start);
      clearInterval(retry);
    },
  };
}

export interface BoundedOptions extends AbortOptions {
  message: string;
  timeout?: number;
}

export abstract class DuckDBSession implements Disposable {
  #inFlight: Promise<void> = Promise.resolve();
  #interrupted = false;

  constructor(
    protected readonly instance: DuckDBInstance,
    readonly conn: DuckDBConnection,
  ) {}

  protected abstract cancel(): void;

  protected release(_interrupted: boolean): void {
    try {
      this.conn.closeSync();
    } catch {}
  }

  bounded<T>(work: Promise<T>, { signal, message, timeout: ttl = FEDERATED_QUERY_TIMEOUT }: BoundedOptions): Promise<T> {
    const deadline = timeout.signal(signal, ttl);
    this.#inFlight = this.#settled(work, deadline);
    return timeout(work, ttl, { message, signal: deadline });
  }

  async #settled(work: Promise<unknown>, deadline: AbortSignal): Promise<void> {
    using _interrupt = interruptOnAbort({ interrupt: () => this.#interrupt() }, deadline);
    await work.catch(() => {});
  }

  #interrupt(): void {
    this.#interrupted = true;
    this.cancel();
  }

  [Symbol.dispose](): void {
    void this.#inFlight.finally(() => this.release(this.#interrupted));
  }
}
