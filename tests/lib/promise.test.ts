import { describe, expect, it } from "vitest";
import { once } from "@/lib/promise";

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
