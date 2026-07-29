import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createBatcher } from "@/lib/batcher";

describe("createBatcher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("holds items until the size threshold, then writes them as one batch", () => {
    const writes: number[][] = [];
    const b = createBatcher<number>({ size: 3, intervalMs: 1000, flush: (i) => writes.push(i) });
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
    const b = createBatcher<number>({ size: 100, intervalMs: 1000, flush: (i) => writes.push(i) });
    b.add(1);
    vi.advanceTimersByTime(999);
    expect(writes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(writes).toEqual([[1]]);
  });

  it("times from the first item of a batch, not the most recent", () => {
    // Otherwise a steady trickle of items could defer the flush indefinitely.
    const writes: number[][] = [];
    const b = createBatcher<number>({ size: 100, intervalMs: 1000, flush: (i) => writes.push(i) });
    b.add(1);
    vi.advanceTimersByTime(600);
    b.add(2);
    vi.advanceTimersByTime(400);
    expect(writes).toEqual([[1, 2]]);
  });

  it("flushes on demand", () => {
    const writes: number[][] = [];
    const b = createBatcher<number>({ size: 100, intervalMs: 1000, flush: (i) => writes.push(i) });
    b.add(1);
    b.flush();
    expect(writes).toEqual([[1]]);
  });

  it("does nothing when flushed with an empty queue", () => {
    const flush = vi.fn();
    createBatcher<number>({ size: 10, intervalMs: 1000, flush }).flush();
    expect(flush).not.toHaveBeenCalled();
  });

  it("writes through immediately when size is 1", () => {
    const writes: number[][] = [];
    const b = createBatcher<number>({ size: 1, intervalMs: 1000, flush: (i) => writes.push(i) });
    b.add(1);
    b.add(2);
    expect(writes).toEqual([[1], [2]]);
    expect(b.pending).toBe(0);
  });

  it("drops a failing batch instead of retrying it forever", () => {
    // A batch that can't be written usually can't be written on the next
    // attempt either; requeueing would stall everything behind it and grow the
    // queue without bound.
    const onError = vi.fn<(error: unknown, items: number[]) => void>();
    const flush = vi.fn<(items: number[]) => void>(() => {
      throw new Error("disk full");
    });
    const b = createBatcher<number>({ size: 2, intervalMs: 1000, flush, onError });
    b.add(1);
    b.add(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][1]).toEqual([1, 2]);
    expect(b.pending).toBe(0);

    b.add(3);
    b.add(4);
    expect(flush).toHaveBeenCalledTimes(2);
    expect(flush.mock.calls[1][0]).toEqual([3, 4]);
  });

  it("does not throw out of add() when the write fails and no handler is given", () => {
    const b = createBatcher<number>({
      size: 1,
      intervalMs: 1000,
      flush: () => {
        throw new Error("nope");
      },
    });
    expect(() => b.add(1)).not.toThrow();
  });

  it("clears the pending timer on an early flush", () => {
    const writes: number[][] = [];
    const b = createBatcher<number>({ size: 100, intervalMs: 1000, flush: (i) => writes.push(i) });
    b.add(1);
    b.flush();
    vi.advanceTimersByTime(5000);
    // The elapsed timer must not fire a second, empty write.
    expect(writes).toEqual([[1]]);
  });
});
