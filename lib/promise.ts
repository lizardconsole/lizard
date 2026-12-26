import type { AbortOptions } from "@/lib/types";
import { humanize } from "@/lib/introspect/heuristics";

export const NEVER_ABORTED: AbortSignal = new AbortController().signal;

type Task<T> = () => T | Promise<T>;

type SignalTask<T> = (opts: AbortOptions) => Promise<T>;

export function share<T>(run: SignalTask<T>): share.Task<T> {
  const controller = new AbortController();
  const promise = Promise.resolve().then(() => {
    controller.signal.throwIfAborted();
    return run({ signal: controller.signal });
  });
  let waiters = 0;
  let settled = false;
  function settle(): void {
    settled = true;
  }
  promise.then(settle, settle);
  return {
    promise,
    get cancelled() {
      return controller.signal.aborted;
    },
    join({ signal }) {
      if (signal.aborted) return Promise.reject(signal.reason);
      waiters++;
      return new Promise<T>((resolve, reject) => {
        let left = false;
        function leave(): void {
          if (left) return;
          left = true;
          waiters--;
          signal.removeEventListener("abort", onAbort);
        }
        function onAbort(): void {
          leave();
          if (waiters === 0 && !settled) controller.abort(signal.reason);
          reject(signal.reason);
        }
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then(
          (value) => {
            leave();
            resolve(value);
          },
          (e: unknown) => {
            leave();
            reject(e);
          },
        );
      });
    },
  };
}

export namespace share {
  export interface Task<T> {
    readonly promise: Promise<T>;
    readonly cancelled: boolean;
    join(opts: AbortOptions): Promise<T>;
  }

  export interface ByKey<T> {
    (key: string, task: SignalTask<T>, opts: AbortOptions): Promise<T>;
  }

  export function byKey<T>(): ByKey<T> {
    const running = new Map<string, Task<T>>();
    function start(key: string, task: SignalTask<T>): Task<T> {
      const started = share(task);
      running.set(key, started);
      void started.promise
        .finally(() => {
          if (running.get(key) === started) running.delete(key);
        })
        .catch(() => {});
      return started;
    }
    return function run(key, task, opts) {
      const current = running.get(key);
      return (current && !current.cancelled ? current : start(key, task)).join(opts);
    };
  }
}

const inFlight = new WeakMap<Task<unknown>, Promise<unknown>>();

export function once<T>(task: Task<T>): Promise<T> {
  let promise = inFlight.get(task) as Promise<T> | undefined;
  if (!promise) {
    promise = Promise.resolve()
      .then(task)
      .finally(() => inFlight.delete(task));
    inFlight.set(task, promise);
  }
  return promise;
}

const resolved = new WeakMap<Task<unknown>, Promise<unknown>>();

export namespace once {
  export function cached<T>(task: Task<T>): Promise<T> {
    let promise = resolved.get(task) as Promise<T> | undefined;
    if (!promise) {
      const pending: Promise<T> = Promise.resolve()
        .then(task)
        .catch((e: unknown) => {
          if (resolved.get(task) === pending) resolved.delete(task);
          throw e;
        });
      promise = pending;
      resolved.set(task, promise);
    }
    return promise;
  }

  export namespace cached {
    export interface ByKey<T> {
      (key: string, create: Task<T>): Promise<T>;
      peek(key: string): Promise<T> | undefined;
      delete(key: string, expected?: Promise<T>): void;
    }

    export function byKey<T>(): ByKey<T> {
      const store = new Map<string, Promise<T>>();
      function remove(key: string, expected?: Promise<T>): void {
        if (expected === undefined || store.get(key) === expected) store.delete(key);
      }
      function getOrCreate(key: string, create: Task<T>): Promise<T> {
        const existing = store.get(key);
        if (existing) return existing;
        const pending: Promise<T> = Promise.resolve()
          .then(create)
          .catch((e) => {
            remove(key, pending);
            throw e;
          });
        store.set(key, pending);
        return pending;
      }
      function peek(key: string): Promise<T> | undefined {
        return store.get(key);
      }
      getOrCreate.peek = peek;
      getOrCreate.delete = remove;
      return getOrCreate;
    }
  }
}

export class TimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(message: string, timeoutMs: number) {
    super(message);
    this.name = "TimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

function deadlineError(reason: unknown, message: string, ms: number): Error {
  if (reason instanceof DOMException && reason.name === "TimeoutError") return new TimeoutError(message, ms);
  return reason instanceof Error ? reason : new Error(String(reason));
}

export interface TimeoutOptions extends Partial<AbortOptions> {
  message?: string;
}

export function timeout<T>(work: Promise<T>, ms: number, opts: TimeoutOptions = {}): Promise<T> {
  const message = opts.message ?? `Timed out after ${humanize.duration(ms)}`;
  const deadline = timeout.signal(opts.signal ?? NEVER_ABORTED, ms);
  const cleanup = new AbortController();
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(deadlineError(deadline.reason, message, ms));
    if (deadline.aborted) return fail();
    deadline.addEventListener("abort", fail, { once: true, signal: cleanup.signal });
  });
  return Promise.race([work, aborted]).finally(() => cleanup.abort()) as Promise<T>;
}

export namespace timeout {
  export function signal(parent: AbortSignal, ms: number): AbortSignal {
    return AbortSignal.any([parent, AbortSignal.timeout(ms)]);
  }
}
