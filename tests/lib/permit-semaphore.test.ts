import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cache/redis", () => ({
  redis: {
    eval: async () => {
      throw new Error("connect ECONNREFUSED");
    },
    zadd: async () => 0,
    zrem: async () => 0,
  },
}));

const { createPermitSemaphore } = await import("@/lib/cache/semaphore");

describe("redis permit semaphore", () => {
  it("falls back to a local permit when redis is unreachable instead of failing the query", async () => {
    const semaphore = createPermitSemaphore("connection:test", 1);
    const release = await semaphore.acquire(new AbortController().signal);

    let second = false;
    const waiting = semaphore.acquire(new AbortController().signal).then((releaseSecond) => {
      second = true;
      releaseSecond();
    });
    await Promise.resolve();
    expect(second).toBe(false);

    release();
    await waiting;
    expect(second).toBe(true);
  });
});
