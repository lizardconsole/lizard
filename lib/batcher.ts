import { onShutdown } from "@/lib/shutdown";

export interface Batcher<T> {
  add(item: T): void;
  flush(): Promise<void>;
  readonly pending: number;
}

export interface BatcherOptions<T> {
  size: number;
  intervalMs: number;
  flush: (items: T[]) => unknown;
  onError?: (error: unknown, items: T[]) => void;
}

export function createBatcher<T>(opts: BatcherOptions<T>): Batcher<T> {
  const { size, intervalMs, flush: write, onError } = opts;
  const queue: T[] = [];
  const inFlight = new Set<Promise<void>>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hooksRegistered = false;

  function run(items: T[]): Promise<void> {
    const done = (async () => {
      try {
        await write(items);
      } catch (e) {
        onError?.(e, items);
      }
    })();
    inFlight.add(done);
    void done.finally(() => inFlight.delete(done));
    return done;
  }

  function clearTimer(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function flush(): Promise<void> {
    clearTimer();
    if (queue.length > 0) run(queue.splice(0, queue.length));
    return Promise.all(inFlight).then(() => undefined);
  }

  function registerExitHooks(): void {
    if (hooksRegistered) return;
    hooksRegistered = true;
    onShutdown(flush);
  }

  return {
    add(item: T): void {
      if (size <= 1) {
        void run([item]);
        return;
      }
      queue.push(item);
      registerExitHooks();
      if (queue.length >= size) {
        void flush();
      } else if (!timer) {
        timer = setTimeout(() => void flush(), intervalMs);
        timer.unref?.();
      }
    },
    flush,
    get pending() {
      return queue.length;
    },
  };
}
