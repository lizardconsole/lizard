import { describe, it, expect } from "vitest";
import { PoolRegistry } from "@/app/api/database/pool/registry";

const MINUTE = 60_000;

function registry() {
  const closed: string[] = [];
  const reg = new PoolRegistry<string>({ idleMs: 10 * MINUTE, dispose: (v) => closed.push(v) });
  return { reg, closed };
}

describe("PoolRegistry", () => {
  it("returns a pool that is still in use", () => {
    const { reg } = registry();
    reg.set("a", "pool-a");
    expect(reg.get("a")).toBe("pool-a");
  });

  it("closes and forgets a pool nobody has touched", () => {
    // The leak this exists for: the cache only ever grew, so at a database
    // per microservice every connection anyone opened once kept a live pool.
    const { reg, closed } = registry();
    reg.set("a", "pool-a");
    reg.sweep(Date.now() + 11 * MINUTE);
    expect(reg.size).toBe(0);
    expect(closed).toEqual(["pool-a"]);
    expect(reg.get("a")).toBeUndefined();
  });

  it("keeps a pool that is used again before the window elapses", () => {
    const { reg, closed } = registry();
    reg.set("a", "pool-a");
    // Each access marks it used, so a busy connection never pays to reconnect.
    reg.get("a");
    reg.sweep(Date.now() + 9 * MINUTE);
    expect(closed).toEqual([]);
    expect(reg.get("a")).toBe("pool-a");
  });

  it("sweeps on access, so a stale entry is never handed out", () => {
    const { reg, closed } = registry();
    reg.set("a", "pool-a");
    reg.set("b", "pool-b");
    // No explicit sweep — get() does it, which is when the count is growing.
    const spy = { now: Date.now() + 11 * MINUTE };
    const originalNow = Date.now;
    Date.now = () => spy.now;
    try {
      expect(reg.get("a")).toBeUndefined();
    } finally {
      Date.now = originalNow;
    }
    expect(closed.sort()).toEqual(["pool-a", "pool-b"]);
  });

  it("closes a pool dropped explicitly, once", () => {
    // closePools() relies on delete() disposing — calling end() beside it too
    // would close the same pool twice.
    const { reg, closed } = registry();
    reg.set("a", "pool-a");
    reg.delete("a");
    reg.delete("a");
    expect(closed).toEqual(["pool-a"]);
  });

  it("survives a dispose that throws", () => {
    const reg = new PoolRegistry<string>({
      idleMs: 0,
      dispose: () => {
        throw new Error("already closed");
      },
    });
    reg.set("a", "pool-a");
    expect(() => reg.sweep(Date.now() + 1)).not.toThrow();
    expect(reg.size).toBe(0);
  });

  it("clears everything for shutdown", () => {
    const { reg, closed } = registry();
    reg.set("a", "pool-a");
    reg.set("b", "pool-b");
    reg.clear();
    expect(reg.size).toBe(0);
    expect(closed.sort()).toEqual(["pool-a", "pool-b"]);
  });

  it("enumerates keys for callers that can't build them directly", () => {
    // mongo/duckdb-pool.ts's closePools uses this to find every
    // "connectionId:timezone" entry for a connection without knowing every
    // timezone in use up front — unlike postgres/mysql's closePools, whose
    // keys are just connectionId:role for a fixed, known set of roles.
    const { reg } = registry();
    reg.set("conn1:UTC", "pool-1-utc");
    reg.set("conn1:America/New_York", "pool-1-ny");
    reg.set("conn2:UTC", "pool-2-utc");
    expect([...reg.keys()].sort()).toEqual(["conn1:America/New_York", "conn1:UTC", "conn2:UTC"]);
  });

  it("deletes by key prefix via keys(), the pattern closePools relies on", () => {
    const { reg, closed } = registry();
    reg.set("conn1:UTC", "pool-1-utc");
    reg.set("conn1:America/New_York", "pool-1-ny");
    reg.set("conn2:UTC", "pool-2-utc");
    for (const key of reg.keys()) {
      if (key.startsWith("conn1:")) reg.delete(key);
    }
    expect(closed.sort()).toEqual(["pool-1-ny", "pool-1-utc"]);
    expect(reg.get("conn2:UTC")).toBe("pool-2-utc");
  });
});
