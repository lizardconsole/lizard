export interface DebounceOptions {
  wait: number;
}

export interface DebounceCallback<A extends unknown[]> {
  (...args: A): void;
}

const callbacks = new WeakMap<Function, Function>();
const timers = new WeakMap<Function, ReturnType<typeof setTimeout>>();
const pendingArgs = new WeakMap<Function, unknown[]>();

export function debounce<A extends unknown[]>(callback: DebounceCallback<A>, { wait }: DebounceOptions): DebounceCallback<A> {
  function debounced(...args: A) {
    pendingArgs.set(debounced, args);
    clearTimeout(timers.get(debounced));
    timers.set(
      debounced,
      setTimeout(() => debounce.flush(debounced), wait),
    );
  }

  callbacks.set(debounced, callback);
  return debounced;
}

export namespace debounce {
  export function flush(fn: Function): void {
    clearTimeout(timers.get(fn));
    timers.delete(fn);
    const args = pendingArgs.get(fn);
    if (!args) return;
    pendingArgs.delete(fn);
    callbacks.get(fn)?.(...args);
  }

  export function cancel(fn: Function): void {
    clearTimeout(timers.get(fn));
    timers.delete(fn);
    pendingArgs.delete(fn);
  }
}
