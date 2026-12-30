import { createGlobal } from "@/lib/global";
import { onShutdown } from "@/lib/shutdown";

export interface BatchWriterOptions<T> {
  size: number;
  interval: number;
  write(items: T[]): unknown;
  onError?(error: unknown, items: T[]): void;
}

export function createBatchWriter<T>(key: string, options: BatchWriterOptions<T>): BatchWriter<T> {
  return createGlobal(`batch-writer.${key}`, () => new BatchWriter(options));
}

export class BatchWriter<T> {
  readonly #options: BatchWriterOptions<T>;
  #queue: T[] = [];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #current: Promise<void> | null = null;
  #next: Promise<void> | null = null;

  constructor(options: BatchWriterOptions<T>) {
    this.#options = options;
    onShutdown(() => this.flush());
  }

  get pending(): number {
    return this.#queue.length;
  }

  add(item: T): void {
    this.#queue.push(item);
    if (this.#queue.length >= this.#options.size) {
      void this.flush();
      return;
    }
    this.#timer ??= setTimeout(() => void this.flush(), this.#options.interval).unref();
  }

  flush(): Promise<void> {
    this.#clearTimer();
    if (this.#next) return this.#next;
    if (!this.#current) return this.#writeQueue();
    if (this.#queue.length === 0) return this.#current;
    this.#next = this.#current.then(() => {
      this.#next = null;
      return this.#writeQueue();
    });
    return this.#next;
  }

  #writeQueue(): Promise<void> {
    this.#clearTimer();
    if (this.#queue.length === 0) return Promise.resolve();
    const items = this.#queue;
    this.#queue = [];
    this.#current = this.#write(items).finally(() => {
      this.#current = null;
    });
    return this.#current;
  }

  async #write(items: T[]): Promise<void> {
    try {
      await this.#options.write(items);
    } catch (e) {
      this.#options.onError?.(e, items);
    }
  }

  #clearTimer(): void {
    if (!this.#timer) return;
    clearTimeout(this.#timer);
    this.#timer = null;
  }
}
