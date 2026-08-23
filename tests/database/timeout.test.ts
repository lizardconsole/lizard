import { describe, it, expect } from "vitest";
import { withTimeout, TimeoutError } from "@/lib/timeout";

const after = <T>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const noAbort = { signal: new AbortController().signal };

describe("withTimeout", () => {
  it("resolves with the work's value when it finishes in time", async () => {
    await expect(withTimeout(after(1, "done"), 500, "too slow", noAbort)).resolves.toBe("done");
  });

  it("rejects with a TimeoutError carrying the limit and message", async () => {
    const err = await withTimeout(after(500, "never"), 5, "introspection too slow", noAbort).catch((e) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect(err.message).toBe("introspection too slow");
    expect(err.timeoutMs).toBe(5);
  });

  it("passes through the work's own rejection rather than masking it", async () => {
    const boom = Promise.reject(new Error("connection refused"));
    const err = await withTimeout(boom, 500, "too slow", noAbort).catch((e) => e);
    expect(err).not.toBeInstanceOf(TimeoutError);
    expect(err.message).toBe("connection refused");
  });

  it("does not leave the timer holding the event loop open", async () => {
    // A live timer per call would, across a fan-out over a large registry,
    // mean thousands of pending timers after the work already finished.
    const before = process.getActiveResourcesInfo?.().filter((r) => r === "Timeout").length ?? 0;
    await withTimeout(after(1, 1), 30_000, "too slow", noAbort);
    const remaining = process.getActiveResourcesInfo?.().filter((r) => r === "Timeout").length ?? 0;
    expect(remaining).toBeLessThanOrEqual(before);
  });

  it("does not surface a late rejection as an unhandled rejection", async () => {
    const late = new Promise((_, reject) => setTimeout(() => reject(new Error("late failure")), 20));
    await expect(withTimeout(late, 5, "too slow", noAbort)).rejects.toBeInstanceOf(TimeoutError);
    // Give the late rejection time to fire; an unhandled one would fail the run.
    await after(40, null);
  });
});
