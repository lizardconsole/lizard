import { describe, it, expect } from "vitest";
import { timeout, TimeoutError } from "@/lib/promise";

const after = <T>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const noAbort = { signal: new AbortController().signal };

describe("timeout", () => {
  it("resolves with the work's value when it finishes in time", async () => {
    await expect(timeout(after(1, "done"), 500, noAbort)).resolves.toBe("done");
  });

  it("rejects with a TimeoutError carrying the limit and message", async () => {
    const err = await timeout(after(500, "never"), 5, { ...noAbort, message: "introspection too slow" }).catch((e) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect(err.message).toBe("introspection too slow");
    expect(err.timeoutMs).toBe(5);
  });

  it("uses a default message naming the limit", async () => {
    const err = await timeout(after(500, "never"), 5).catch((e) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect(err.message).toBe("Timed out after 5 milliseconds");
  });

  it("passes through the work's own rejection rather than masking it", async () => {
    const boom = Promise.reject(new Error("connection refused"));
    const err = await timeout(boom, 500, noAbort).catch((e) => e);
    expect(err).not.toBeInstanceOf(TimeoutError);
    expect(err.message).toBe("connection refused");
  });

  it("does not leave the timer holding the event loop open", async () => {
    const before = process.getActiveResourcesInfo?.().filter((r) => r === "Timeout").length ?? 0;
    await timeout(after(1, 1), 30_000, noAbort);
    const remaining = process.getActiveResourcesInfo?.().filter((r) => r === "Timeout").length ?? 0;
    expect(remaining).toBeLessThanOrEqual(before);
  });

  it("does not surface a late rejection as an unhandled rejection", async () => {
    const late = new Promise((_, reject) => setTimeout(() => reject(new Error("late failure")), 20));
    await expect(timeout(late, 5, noAbort)).rejects.toBeInstanceOf(TimeoutError);
    await after(40, null);
  });
});
