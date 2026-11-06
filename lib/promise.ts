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
