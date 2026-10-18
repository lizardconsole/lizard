type Task<T> = () => T | Promise<T>;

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
