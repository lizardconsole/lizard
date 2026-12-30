import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { BatchWriter } from "@/lib/batch-writer";

describe("BatchWriter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("holds items until the size threshold, then writes them as one batch", () => {
    const writes: number[][] = [];
    const b = new BatchWriter<number>({ size: 3, interval: 1000, write: (i) => writes.push(i) });
    b.add(1);
    b.add(2);
    expect(writes).toEqual([]);
    expect(b.pending).toBe(2);
    b.add(3);
    expect(writes).toEqual([[1, 2, 3]]);
    expect(b.pending).toBe(0);
  });

  it("writes a partial batch once the interval elapses", () => {
    const writes: number[][] = [];
    const b = new BatchWriter<number>({ size: 100, interval: 1000, write: (i) => writes.push(i) });
    b.add(1);
    vi.advanceTimersByTime(999);
    expect(writes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(writes).toEqual([[1]]);
  });

  it("times from the first item of a batch, not the most recent", () => {
    const writes: number[][] = [];
    const b = new BatchWriter<number>({ size: 100, interval: 1000, write: (i) => writes.push(i) });
    b.add(1);
    vi.advanceTimersByTime(600);
    b.add(2);
    vi.advanceTimersByTime(400);
    expect(writes).toEqual([[1, 2]]);
  });

  it("does nothing when flushed with an empty queue", async () => {
    const write = vi.fn();
    await new BatchWriter<number>({ size: 10, interval: 1000, write }).flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("writes one batch at a time and sends everything that waited together", async () => {
    const writes: number[][] = [];
    const finish: (() => void)[] = [];
    const b = new BatchWriter<number>({
      size: 2,
      interval: 1000,
      write(items) {
        writes.push(items);
        return new Promise<void>((resolve) => finish.push(resolve));
      },
    });
    for (let i = 1; i <= 7; i++) b.add(i);
    expect(writes).toEqual([[1, 2]]);

    const flushed = b.flush();
    finish[0]!();
    await vi.waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual([3, 4, 5, 6, 7]);
    finish[1]!();
    await flushed;
    expect(b.pending).toBe(0);
  });

  it("flush waits for the batch being written even when nothing is queued", async () => {
    let finish = () => {};
    let flushed = false;
    const b = new BatchWriter<number>({ size: 1, interval: 1000, write: () => new Promise<void>((resolve) => (finish = resolve)) });
    b.add(1);
    const done = b.flush().then(() => (flushed = true));
    await Promise.resolve();
    expect(flushed).toBe(false);
    finish();
    await done;
    expect(flushed).toBe(true);
  });

  it("drops a failing batch and keeps writing later ones", async () => {
    const onError = vi.fn<(error: unknown, items: number[]) => void>();
    const write = vi.fn<(items: number[]) => void>(() => {
      throw new Error("disk full");
    });
    const b = new BatchWriter<number>({ size: 2, interval: 1000, write, onError });
    b.add(1);
    b.add(2);
    await b.flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![1]).toEqual([1, 2]);

    b.add(3);
    b.add(4);
    await b.flush();
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![0]).toEqual([3, 4]);
  });

  it("does not throw out of add() when the write fails and no handler is given", () => {
    const b = new BatchWriter<number>({
      size: 1,
      interval: 1000,
      write() {
        throw new Error("nope");
      },
    });
    expect(() => b.add(1)).not.toThrow();
  });

  it("clears the pending timer on an early flush", async () => {
    const writes: number[][] = [];
    const b = new BatchWriter<number>({ size: 100, interval: 1000, write: (i) => writes.push(i) });
    b.add(1);
    await b.flush();
    vi.advanceTimersByTime(5000);
    expect(writes).toEqual([[1]]);
  });
});
