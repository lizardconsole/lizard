import { setTimeout as sleep } from "node:timers/promises";
import { describe, it, expect } from "vitest";
import { PoolRegistry, poolRegistrySizes } from "@/app/api/database/pool/registry";

const MINUTE = 60_000;

interface RegistryOptions {
  idleMs?: number;
  maxSize?: number;
}

let registries = 0;

function registry({ idleMs = 10 * MINUTE, maxSize }: RegistryOptions = {}) {
  const closed: string[] = [];
  let created = 0;
  const name = `test-${++registries}`;
  const reg = new PoolRegistry({
    name,
    idleMs,
    ...(maxSize !== undefined && { maxSize }),
    key: (name: string, role: string = "read") => [name, role],
    create: (name: string, role: string = "read") => {
      created++;
      return `pool-${name}-${role}`;
    },
    dispose: (v) => closed.push(v),
  });
  return { reg, name, closed, created: () => created };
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

  it("closes a pool nobody has touched without waiting for the next call", async () => {
    const { reg, closed } = registry({ idleMs: 50 });
    reg.acquire("a");
    await sleep(150);
    expect(closed).toEqual(["pool-a-read"]);
    expect(reg.size).toBe(0);
    expect(reg.get(["a", "read"])).toBeUndefined();
  });

  it("keeps a pool that is used again before the window elapses", async () => {
    const { reg, closed } = registry({ idleMs: 200 });
    reg.acquire("a");
    await sleep(120);
    expect(reg.get(["a", "read"])).toBe("pool-a-read");
    await sleep(120);
    expect(closed).toEqual([]);
    expect(reg.get(["a", "read"])).toBe("pool-a-read");
  });

  it("closes the least recently used pool when full", () => {
    const { reg, closed } = registry({ maxSize: 2 });
    reg.acquire("a");
    reg.acquire("b");
    reg.get(["a", "read"]);
    reg.acquire("c");
    expect(closed).toEqual(["pool-b-read"]);
    expect(reg.size).toBe(2);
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
      name: "test-failing",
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
    await sleep(0);
    await expect(reg.acquire("a")).resolves.toBe("ok");
    expect(attempts).toBe(2);
  });

  it("survives a dispose that throws", () => {
    const reg = new PoolRegistry({
      name: "test-throwing",
      idleMs: MINUTE,
      key: (name: string) => [name],
      create: (name: string) => name,
      dispose: () => {
        throw new Error("already closed");
      },
    });
    reg.acquire("a");
    expect(() => reg.delete(["a"])).not.toThrow();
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

  it("reports how many entries each registry holds", () => {
    const { reg, name } = registry();
    reg.acquire("a");
    reg.acquire("b");
    expect(poolRegistrySizes()[name]).toBe(2);
  });

  it("shares one set of pools between copies of the same registry", () => {
    const { reg, name, created } = registry();
    const copy = new PoolRegistry({
      name,
      idleMs: MINUTE,
      key: (key: string, role: string = "read") => [key, role],
      create: () => "from-copy",
      dispose: () => {},
    });
    reg.acquire("a");
    expect(copy.acquire("a")).toBe("pool-a-read");
    expect(created()).toBe(1);
    expect(poolRegistrySizes()[name]).toBe(1);
  });
});
