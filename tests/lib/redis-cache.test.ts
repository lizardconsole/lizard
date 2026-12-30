import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Redis } from "ioredis";
import type { ExportSpec } from "@/app/api/data/types";

const REDIS_URL = process.env.LIZARD_TEST_REDIS_URL;

describe.skipIf(!REDIS_URL)("redis-backed cache features", async () => {
  if (!REDIS_URL) return;
  process.env.LIZARD_CACHE_URL = REDIS_URL;
  const { redis, cache } = await import("@/lib/cache");
  const { createPermitSemaphore } = await import("@/lib/cache/semaphore");
  const { bus } = await import("@/lib/bus");
  const exportsModule = await import("@/lib/exports/streams");

  const admin = new Redis(REDIS_URL!);

  async function clearLizardKeys() {
    let cursor = "0";
    do {
      const [next, keys] = await admin.scan(cursor, "MATCH", "lizard:*", "COUNT", 500);
      if (keys.length > 0) await admin.del(...keys);
      cursor = next;
    } while (cursor !== "0");
  }

  beforeAll(clearLizardKeys);
  afterAll(async () => {
    await clearLizardKeys();
    admin.disconnect();
    redis?.disconnect();
    bus.disconnect();
  });

  it("stores, reads and expires values via the cache", async () => {
    await cache.set("test:a", { n: 1 }, 60_000);
    await cache.set("test:b", { n: 2 }, 60_000);
    expect(await cache.get("test:a")).toEqual({ n: 1 });
    await cache.delete("test:a");
    expect(await cache.get("test:a")).toBeUndefined();
  });

  it("limits concurrent permits across semaphore instances", async () => {
    const first = createPermitSemaphore("test-limit", 1);
    const second = createPermitSemaphore("test-limit", 1);
    const release = await first.acquire(new AbortController().signal);
    let acquired = false;
    const waiting = second.acquire(new AbortController().signal).then((r) => {
      acquired = true;
      return r;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(acquired).toBe(false);
    release();
    const releaseSecond = await waiting;
    expect(acquired).toBe(true);
    releaseSecond();

    const blocker = await first.acquire(new AbortController().signal);
    await expect(second.acquire(AbortSignal.timeout(100))).rejects.toThrow(/Aborted/);
    blocker();
  });

  it("claims an export token exactly once and only for its owner", async () => {
    const spec = { connection: "main", table: "orders", format: "csv", columns: [], labelColumns: [] } as unknown as ExportSpec;
    const token = await exportsModule.createExportStream(spec, "user-1");
    expect(await exportsModule.claimExportStream(token, "user-2")).toBeNull();
    const claimed = await exportsModule.claimExportStream(token, "user-1");
    expect(claimed?.spec).toEqual(spec);
    expect(await exportsModule.claimExportStream(token, "user-1")).toBeNull();
    expect(await exportsModule.getExportStreamProgress(token, "user-1")).toMatchObject({ status: "streaming" });
    expect(await exportsModule.getExportStreamProgress(token, "user-2")).toBeNull();

    expect(await exportsModule.cancelExportStream(token, "user-1")).toBe(true);
    expect(claimed?.signal.aborted).toBe(true);
    exportsModule.finishExportStream(token, { cancelled: true });
    await vi.waitFor(async () =>
      expect(await exportsModule.getExportStreamProgress(token, "user-1")).toMatchObject({ status: "cancelled" }),
    );
  });

  it("records the final row count when an export finishes, even inside the progress throttle window", async () => {
    const token = await exportsModule.createExportStream({ connection: "main" } as unknown as ExportSpec, "user-1");
    await exportsModule.claimExportStream(token, "user-1");
    exportsModule.reportExportProgress(token, 100);
    exportsModule.reportExportProgress(token, 50_000);
    exportsModule.finishExportStream(token, { cancelled: false });
    await vi.waitFor(async () =>
      expect(await exportsModule.getExportStreamProgress(token, "user-1")).toMatchObject({ status: "done", rowCount: 50_000 }),
    );
  });

  it("cancels a pending export before it is claimed", async () => {
    const token = await exportsModule.createExportStream({ connection: "main" } as unknown as ExportSpec, "user-1");
    expect(await exportsModule.cancelExportStream(token, "user-1")).toBe(true);
    expect(await exportsModule.claimExportStream(token, "user-1")).toBeNull();
  });

  it("delivers bus messages locally once and from other instances", async () => {
    const received: string[] = [];
    const listener = (e: Event) => received.push((e as CustomEvent<string>).detail);
    bus.addEventListener("test-channel", listener);
    bus.dispatch(new CustomEvent("test-channel", { detail: "local" }));
    await admin.publish("lizard:bus", JSON.stringify({ origin: "another-instance", channel: "test-channel", payload: "remote" }));
    await vi.waitFor(() => expect(received).toEqual(["local", "remote"]));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(received).toEqual(["local", "remote"]);
    bus.removeEventListener("test-channel", listener);
  });
});
