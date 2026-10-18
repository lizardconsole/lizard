import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = await mkdtemp(path.join(tmpdir(), "lizard-cached-"));
process.env.LIZARD_CACHE_URL = `sqlite://${path.join(root, "cache.sqlite")}`;

const { cache, cacheNamespace, cached, hashKey } = await import("@/lib/cache");

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("cached", () => {
  it("computes once and serves the stored value afterwards", async () => {
    let calls = 0;
    const load = async () => ++calls;
    expect(await cached(["test", "once"], load)).toBe(1);
    expect(await cached(["test", "once"], load)).toBe(1);
    expect(calls).toBe(1);
  });

  it("revalidate recomputes and overwrites the stored value", async () => {
    await cached(["test", "revalidate"], async () => "old");
    expect(await cached.revalidate(["test", "revalidate"], async () => "new")).toBe("new");
    expect(await cached(["test", "revalidate"], async () => "unused")).toBe("new");
  });

  it("invalidate removes the entry so the next read recomputes", async () => {
    await cached(["test", "invalidate"], async () => "first");
    await cached.invalidate(["test", "invalidate"]);
    expect(await cached(["test", "invalidate"], async () => "second")).toBe("second");
  });

  it("keeps case-sensitive names apart when keyed through hashKey", async () => {
    expect(hashKey("main", "Orders")).not.toBe(hashKey("main", "orders"));
    await cached(["test", hashKey("main", "Orders")], async () => "upper");
    expect(await cached(["test", hashKey("main", "orders")], async () => "lower")).toBe("lower");
  });

  it("clears a namespace without touching the shared cache", async () => {
    await cache.set("test:shared", "kept");
    const namespaced = cacheNamespace("test-namespace");
    await namespaced.set("entry", "dropped");
    await namespaced.clear();
    expect(await namespaced.get("entry")).toBeUndefined();
    expect(await cache.get("test:shared")).toBe("kept");
  });

  it("does not store a value when the callback throws", async () => {
    await expect(
      cached(["test", "throws"], async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await cached(["test", "throws"], async () => "recovered")).toBe("recovered");
  });
});
