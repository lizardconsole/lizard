import type { AbortOptions } from "@/lib/types";

type Task<T> = () => T | Promise<T>;

const inFlight = new WeakMap<Task<unknown>, Promise<unknown>>();

export interface PromiseStore<T> {
  get(key: string): Promise<T> | undefined;
  set(key: string, value: Promise<T>): void;
  delete(key: string): void;
}

export interface Singleton<T> {
  (key: string, create: Task<T>): Promise<T>;
  peek(key: string): Promise<T> | undefined;
  delete(key: string, expected?: Promise<T>): void;
}

export function createSingleton<T>(store: PromiseStore<T> = new Map<string, Promise<T>>()): Singleton<T> {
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

export interface SharedTask<T> {
  readonly promise: Promise<T>;
  readonly cancelled: boolean;
  join(opts: AbortOptions): Promise<T>;
}

export function shareTask<T>(run: (opts: AbortOptions) => Promise<T>): SharedTask<T> {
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

export interface SharedRunner<T> {
  (key: string, task: (opts: AbortOptions) => Promise<T>, opts: AbortOptions): Promise<T>;
}

export function createSharedRunner<T>(): SharedRunner<T> {
  const running = new Map<string, SharedTask<T>>();
  function start(key: string, task: (opts: AbortOptions) => Promise<T>): SharedTask<T> {
    const started = shareTask(task);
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
}
