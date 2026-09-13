export interface Batcher<T> {
  add(item: T): void;
  flush(): void;
  readonly pending: number;
}

export interface BatcherOptions<T> {
  size: number;
  intervalMs: number;
  flush: (items: T[]) => void;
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
      onError?.(e, items);
    }
  }

  function flush(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0) return;
    run(queue.splice(0, queue.length));
  }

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
        timer.unref?.();
      }
    },
    flush,
    get pending() {
      return queue.length;
    },
  };
}
