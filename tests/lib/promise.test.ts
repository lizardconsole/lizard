import { describe, expect, it } from "vitest";
import { createSingleton, once } from "@/lib/promise";

describe("createSingleton", () => {
  it("creates once per key and keeps the value after it settles", async () => {
    const getOrCreate = createSingleton<number>();
    let calls = 0;
    const create = async () => ++calls;
    const [a, b] = [getOrCreate("x", create), getOrCreate("x", create)];
    expect(b).toBe(a);
    expect(await a).toBe(1);
    expect(await getOrCreate("x", create)).toBe(1);
    expect(await getOrCreate("y", create)).toBe(2);
    expect(calls).toBe(2);
  });

  it("evicts a rejected value so the next call retries", async () => {
    const getOrCreate = createSingleton<string>();
    let calls = 0;
    const flaky = async () => {
      calls++;
      if (calls === 1) throw new Error("boom");
      return "ok";
    };
    await expect(getOrCreate("x", flaky)).rejects.toThrow("boom");
    expect(getOrCreate.peek("x")).toBeUndefined();
    expect(await getOrCreate("x", flaky)).toBe("ok");
  });

  it("also evicts when create throws synchronously", async () => {
    const getOrCreate = createSingleton<string>();
    await expect(
      getOrCreate("x", () => {
        throw new Error("sync");
      }),
    ).rejects.toThrow("sync");
    expect(getOrCreate.peek("x")).toBeUndefined();
  });

  it("does not evict a newer value when an older one rejects late", async () => {
    const getOrCreate = createSingleton<string>();
    const { promise: gate, reject } = Promise.withResolvers<string>();
    const stale = getOrCreate("x", () => gate);
    getOrCreate.delete("x");
    const fresh = getOrCreate("x", async () => "fresh");
    reject(new Error("late"));
    await expect(stale).rejects.toThrow("late");
    expect(getOrCreate.peek("x")).toBe(fresh);
  });

  it("deletes only the expected value when one is given", async () => {
    const getOrCreate = createSingleton<string>();
    const old = getOrCreate("x", async () => "old");
    getOrCreate.delete("x");
    const current = getOrCreate("x", async () => "current");
    getOrCreate.delete("x", old);
    expect(getOrCreate.peek("x")).toBe(current);
    getOrCreate.delete("x", current);
    expect(getOrCreate.peek("x")).toBeUndefined();
  });

  it("peeks and deletes without creating", async () => {
    const getOrCreate = createSingleton<string>();
    expect(getOrCreate.peek("x")).toBeUndefined();
    const value = getOrCreate("x", async () => "v");
    expect(getOrCreate.peek("x")).toBe(value);
    getOrCreate.delete("x");
    expect(getOrCreate.peek("x")).toBeUndefined();
  });
});

describe("once", () => {
  it("returns the same promise to every caller while the task is running", async () => {
    let calls = 0;
    const { promise: gate, resolve } = Promise.withResolvers<void>();
    async function writeDb() {
      calls++;
      await gate;
      return calls;
    }

    const first = once(writeDb);
    const second = once(writeDb);
    expect(second).toBe(first);

    resolve();
    expect(await Promise.all([first, second])).toEqual([1, 1]);
    expect(calls).toBe(1);
  });

  it("runs the task again once the previous run has settled", async () => {
    let calls = 0;
    async function writeDb() {
      return ++calls;
    }
    expect(await once(writeDb)).toBe(1);
    expect(await once(writeDb)).toBe(2);
  });

  it("shares a rejection, then lets the next call retry", async () => {
    let calls = 0;
    async function flaky() {
      calls++;
      if (calls === 1) throw new Error("boom");
      return "ok";
    }
    const [a, b] = [once(flaky), once(flaky)];
    await expect(a).rejects.toThrow("boom");
    await expect(b).rejects.toThrow("boom");
    expect(await once(flaky)).toBe("ok");
  });

  it("keeps separate functions independent", async () => {
    async function a() {
      return "a";
    }
    async function b() {
      return "b";
    }
    expect(await Promise.all([once(a), once(b)])).toEqual(["a", "b"]);
  });
});

describe("once.cached", () => {
  it("runs the task once and reuses the result after it settles", async () => {
    let calls = 0;
    async function task() {
      calls++;
      return calls;
    }
    expect(await Promise.all([once.cached(task), once.cached(task)])).toEqual([1, 1]);
    expect(await once.cached(task)).toBe(1);
    expect(calls).toBe(1);
  });

  it("forgets a failure so the next call retries", async () => {
    let calls = 0;
    async function flaky() {
      calls++;
      if (calls === 1) throw new Error("down");
      return "up";
    }
    await expect(once.cached(flaky)).rejects.toThrow("down");
    expect(await once.cached(flaky)).toBe("up");
    expect(await once.cached(flaky)).toBe("up");
    expect(calls).toBe(2);
  });
});
