import { describe, it, expect } from "vitest";
import { PoolRegistry } from "@/app/api/database/pool/registry";

const MINUTE = 60_000;

function registry() {
  const closed: string[] = [];
  let created = 0;
  const reg = new PoolRegistry({
    idleMs: 10 * MINUTE,
    key: (name: string, role: string = "read") => [name, role],
    create: (name: string, role: string = "read") => {
      created++;
      return `pool-${name}-${role}`;
    },
    dispose: (v) => closed.push(v),
  });
  return { reg, closed, created: () => created };
}

describe("PoolRegistry", () => {
  it("creates a pool once and hands the same one back", () => {
    const { reg, created } = registry();
    expect(reg.acquire("a")).toBe("pool-a-read");
    expect(reg.acquire("a")).toBe("pool-a-read");
    expect(created()).toBe(1);
  });

  it("keys on every part, so roles get separate pools", () => {
    const { reg } = registry();
    expect(reg.acquire("a", "read")).toBe("pool-a-read");
    expect(reg.acquire("a", "write")).toBe("pool-a-write");
    expect(reg.get(["a", "write"])).toBe("pool-a-write");
    expect(reg.size).toBe(2);
  });

  it("closes and forgets a pool nobody has touched", () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.sweep(Date.now() + 11 * MINUTE);
    expect(reg.size).toBe(0);
    expect(closed).toEqual(["pool-a-read"]);
    expect(reg.get(["a", "read"])).toBeUndefined();
  });

  it("keeps a pool that is used again before the window elapses", () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.acquire("a");
    reg.sweep(Date.now() + 9 * MINUTE);
    expect(closed).toEqual([]);
    expect(reg.get(["a", "read"])).toBe("pool-a-read");
  });

  it("sweeps on access, so a stale entry is never handed out", () => {
    const { reg, closed, created } = registry();
    reg.acquire("a");
    reg.acquire("b");
    const originalNow = Date.now;
    const later = originalNow() + 11 * MINUTE;
    Date.now = () => later;
    try {
      expect(reg.get(["a", "read"])).toBeUndefined();
      reg.acquire("a");
    } finally {
      Date.now = originalNow;
    }
    expect(closed.sort()).toEqual(["pool-a-read", "pool-b-read"]);
    expect(created()).toBe(3);
  });

  it("closes a pool dropped explicitly, once", () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.delete(["a", "read"]);
    reg.delete(["a", "read"]);
    expect(closed).toEqual(["pool-a-read"]);
  });

  it("only drops the expected value", () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.delete(["a", "read"], "some-other-pool");
    expect(closed).toEqual([]);
    reg.delete(["a", "read"], "pool-a-read");
    expect(closed).toEqual(["pool-a-read"]);
  });

  it("forgets a pool whose creation failed, so the next acquire retries", async () => {
    let attempts = 0;
    const reg = new PoolRegistry({
      idleMs: MINUTE,
      key: (name: string) => [name],
      create: () => {
        attempts++;
        return attempts === 1 ? Promise.reject(new Error("unreachable")) : Promise.resolve("ok");
      },
      dispose: () => {},
      settled: (pending) => pending,
    });
    await expect(reg.acquire("a")).rejects.toThrow("unreachable");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(reg.acquire("a")).resolves.toBe("ok");
    expect(attempts).toBe(2);
  });

  it("survives a dispose that throws", () => {
    const reg = new PoolRegistry({
      idleMs: 0,
      key: (name: string) => [name],
      create: (name: string) => name,
      dispose: () => {
        throw new Error("already closed");
      },
    });
    reg.acquire("a");
    expect(() => reg.sweep(Date.now() + 1)).not.toThrow();
    expect(reg.size).toBe(0);
  });

  it("clears everything for shutdown", () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.acquire("b");
    reg.clear();
    expect(reg.size).toBe(0);
    expect(closed.sort()).toEqual(["pool-a-read", "pool-b-read"]);
  });
});
