import { setTimeout as sleep } from "node:timers/promises";
import { describe, it, expect } from "vitest";
import { PoolRegistry, poolRegistrySizes, type PoolRegistryOptions } from "@/app/api/database/pool/registry";
import { disposable } from "@/lib/utils";

const MINUTE = 60_000;

interface RegistryOptions {
  idleMs?: number;
  maxSize?: number;
}

interface TestPool {
  id: string;
}

type DisposableTestPool = TestPool & AsyncDisposable;

let registries = 0;

function registry({ idleMs = 10 * MINUTE, maxSize }: RegistryOptions = {}) {
  const closed: string[] = [];
  let created = 0;
  const name = `test-${++registries}`;
  function create(key: string, role: string = "read"): DisposableTestPool {
    created++;
    const id = `pool-${key}-${role}`;
    return disposable({ id }, () => closed.push(id));
  }
  const options: PoolRegistryOptions<[string, string?], DisposableTestPool> = {
    name,
    idle: idleMs,
    key: (key: string, role: string = "read") => [key, role],
  };
  if (maxSize !== undefined) options.maxSize = maxSize;
  const reg = new PoolRegistry(create, options);
  return { reg, name, closed, created: () => created };
}

async function settle(): Promise<void> {
  await sleep(0);
}

describe("PoolRegistry", () => {
  it("creates a pool once and hands the same one back", () => {
    const { reg, created } = registry();
    expect(reg.acquire("a").id).toBe("pool-a-read");
    expect(reg.acquire("a").id).toBe("pool-a-read");
    expect(created()).toBe(1);
  });

  it("keys on every part, so roles get separate pools", () => {
    const { reg } = registry();
    expect(reg.acquire("a", "read").id).toBe("pool-a-read");
    expect(reg.acquire("a", "write").id).toBe("pool-a-write");
    expect(reg.get(["a", "write"])?.id).toBe("pool-a-write");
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
    expect(reg.get(["a", "read"])?.id).toBe("pool-a-read");
    await sleep(120);
    expect(closed).toEqual([]);
    expect(reg.get(["a", "read"])?.id).toBe("pool-a-read");
  });

  it("closes the least recently used pool when full", async () => {
    const { reg, closed } = registry({ maxSize: 2 });
    reg.acquire("a");
    reg.acquire("b");
    reg.get(["a", "read"]);
    reg.acquire("c");
    await settle();
    expect(closed).toEqual(["pool-b-read"]);
    expect(reg.size).toBe(2);
  });

  it("closes a pool dropped explicitly, once", async () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.delete(["a", "read"]);
    reg.delete(["a", "read"]);
    await settle();
    expect(closed).toEqual(["pool-a-read"]);
  });

  it("only drops the expected value", async () => {
    const { reg, closed } = registry();
    const pool = reg.acquire("a");
    reg.delete(
      ["a", "read"],
      disposable({ id: "some-other-pool" }, () => {}),
    );
    await settle();
    expect(closed).toEqual([]);
    reg.delete(["a", "read"], pool);
    await settle();
    expect(closed).toEqual(["pool-a-read"]);
  });

  it("forgets a pool whose creation failed, so the next acquire retries", async () => {
    let attempts = 0;
    function create(name: string): Promise<string> & AsyncDisposable {
      attempts++;
      const pending = attempts === 1 ? Promise.reject(new Error("unreachable")) : Promise.resolve(`ok-${name}`);
      return disposable(pending, () => {});
    }
    const reg = new PoolRegistry(create, {
      name: "test-failing",
      idle: MINUTE,
      key: (name: string) => [name],
      settled: (pending) => pending,
    });
    await expect(reg.acquire("a")).rejects.toThrow("unreachable");
    await settle();
    await expect(reg.acquire("a")).resolves.toBe("ok-a");
    expect(attempts).toBe(2);
  });

  it("survives a dispose that fails", async () => {
    function create(name: string): DisposableTestPool {
      return disposable({ id: name }, () => {
        throw new Error("already closed");
      });
    }
    const reg = new PoolRegistry(create, {
      name: "test-throwing",
      idle: MINUTE,
      key: (name: string) => [name],
    });
    reg.acquire("a");
    expect(() => reg.delete(["a"])).not.toThrow();
    await settle();
    expect(reg.size).toBe(0);
  });

  it("clears everything for shutdown", async () => {
    const { reg, closed } = registry();
    reg.acquire("a");
    reg.acquire("b");
    reg.clear();
    await settle();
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
    function createFromCopy(key: string, role: string = "read"): DisposableTestPool {
      return disposable({ id: `copy-${key}-${role}` }, () => {});
    }
    const copy = new PoolRegistry(createFromCopy, {
      name,
      idle: MINUTE,
      key: (key: string, role: string = "read") => [key, role],
    });
    reg.acquire("a");
    expect(copy.acquire("a").id).toBe("pool-a-read");
    expect(created()).toBe(1);
    expect(poolRegistrySizes()[name]).toBe(1);
  });
});
