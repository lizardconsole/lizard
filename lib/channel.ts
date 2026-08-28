/**
 * A minimal push/pull bridge: values are pushed in synchronously from a
 * callback, and read out with `for await`.
 *
 * This exists for the shape the AI SDK hands us — `generateText` reports
 * progress through synchronous callbacks (onStepFinish), while the planning
 * agent (app/api/ai/agent.ts) exposes progress as an async generator the two
 * AI routes stream to the client. Without something in between, progress
 * would have to be buffered into an array and yielded once the whole tool
 * loop had finished, which is precisely when it stops being useful.
 *
 * Unbounded and single-consumer, deliberately: the producer is a bounded
 * tool loop emitting a handful of small events, so there is no backpressure
 * problem worth a more elaborate queue. Values pushed before anyone starts
 * reading are kept and delivered in order, so a producer that runs ahead of
 * its consumer never drops anything.
 */
export class Channel<T> implements AsyncIterable<T> {
  #queue: T[] = [];
  #wake: (() => void) | null = null;
  #ended = false;

  /** Queue a value, waking the reader if it's parked. */
  push(value: T): void {
    this.#queue.push(value);
    this.#flush();
  }

  /** No more values are coming; the reader's loop ends once it drains. */
  end(): void {
    this.#ended = true;
    this.#flush();
  }

  // The waiter is cleared *before* it's resolved, so the next park installs a
  // fresh one rather than the stream re-resolving an already-settled promise
  // and spinning.
  #flush(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      while (this.#queue.length) yield this.#queue.shift() as T;
      if (this.#ended) return;
      const { promise, resolve } = Promise.withResolvers<void>();
      this.#wake = resolve;
      await promise;
    }
  }
}
