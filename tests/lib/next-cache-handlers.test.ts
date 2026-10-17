import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import type { CacheEntry } from "next/dist/server/lib/cache-handlers/types";
import type { IncrementalCacheValue } from "next/dist/server/response-cache/types";

const cacheRoot = await mkdtemp(path.join(tmpdir(), "lizard-next-cache-"));
process.env.LIZARD_CACHE_URL = pathToFileURL(cacheRoot).href;

const { default: IncrementalHandler } = await import("@/cache-handler/incremental");
const { default: useCacheHandler } = await import("@/cache-handler/use-cache");

afterAll(async () => {
  await rm(cacheRoot, { recursive: true, force: true });
});

function fetchValue(body: string): IncrementalCacheValue {
  return { kind: "FETCH", data: { headers: {}, body, url: "https://example.test", status: 200 }, revalidate: 60 } as IncrementalCacheValue;
}

function entry(text: string, overrides: Partial<CacheEntry> = {}): CacheEntry {
  return {
    value: new Blob([text]).stream(),
    tags: ["dashboards"],
    stale: 0,
    timestamp: Date.now(),
    expire: 3600,
    revalidate: 3600,
    ...overrides,
  };
}

describe("incremental cache handler", () => {
  const handler = new IncrementalHandler({ revalidatedTags: [], _requestHeaders: {} });

  it("round-trips a value through the file cache", async () => {
    await handler.set("fetch-key", fetchValue("hello"), { tags: ["users"] });
    const cached = await handler.get("fetch-key", {});
    expect(cached?.value).toMatchObject({ kind: "FETCH", data: { body: "hello" } });
  });

  it("drops an entry once one of its tags is revalidated", async () => {
    await handler.set("tagged", fetchValue("v1"), { tags: ["orders"] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await handler.revalidateTag("orders");
    expect(await handler.get("tagged", {})).toBeNull();
  });

  it("honours soft tags passed at read time", async () => {
    await handler.set("soft", fetchValue("v1"), {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    await handler.revalidateTag(["/dashboards"]);
    expect(await handler.get("soft", { softTags: ["/dashboards"] })).toBeNull();
  });
});

describe("'use cache' handler", () => {
  it("stores the streamed value and returns a fresh stream", async () => {
    await useCacheHandler.set("component", Promise.resolve(entry("<b>cached</b>")));
    const cached = await useCacheHandler.get("component", []);
    expect(await new Response(cached!.value).text()).toBe("<b>cached</b>");
    expect(cached?.tags).toEqual(["dashboards"]);
  });

  it("treats entries past their revalidate window as missing", async () => {
    await useCacheHandler.set("old", Promise.resolve(entry("x", { timestamp: Date.now() - 10_000, revalidate: 1 })));
    expect(await useCacheHandler.get("old", [])).toBeUndefined();
  });

  it("invalidates entries by tag and reports tag expiration", async () => {
    await useCacheHandler.set("tagged", Promise.resolve(entry("x", { tags: ["panels"] })));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await useCacheHandler.updateTags(["panels"]);
    expect(await useCacheHandler.get("tagged", [])).toBeUndefined();
    expect(await useCacheHandler.getExpiration(["panels"])).toBeGreaterThan(0);
    expect(await useCacheHandler.getExpiration(["never-touched"])).toBe(0);
  });
});
