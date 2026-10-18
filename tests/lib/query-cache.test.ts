import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { QueryResult } from "@/lib/types";

const root = await mkdtemp(path.join(tmpdir(), "lizard-query-cache-"));
process.env.LIZARD_CACHE_URL = `sqlite://${path.join(root, "cache.sqlite")}`;
process.env.LIZARD_QUERY_STALE_SECONDS = "60";

const { getCached, setCached } = await import("@/lib/query-cache");

const result: QueryResult = {
  columns: [],
  rows: [{ n: 1 }],
  rowCount: 1,
  truncated: false,
  durationMs: 5,
  connections: ["c"],
  sql: "SELECT 1",
};

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("query cache", () => {
  it("serves a result as fresh within its ttl, then as stale for the stale window, then drops it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    setCached("panel-a", result, 10);

    vi.setSystemTime(new Date("2026-01-01T00:00:05Z"));
    expect(await getCached("panel-a")).toEqual({ result, stale: false });

    vi.setSystemTime(new Date("2026-01-01T00:00:15Z"));
    expect(await getCached("panel-a")).toEqual({ result, stale: true });

    vi.setSystemTime(new Date("2026-01-01T00:01:11Z"));
    expect(await getCached("panel-a")).toBeNull();
  });

  it("returns null for a key that was never cached", async () => {
    expect(await getCached("missing")).toBeNull();
  });
});
