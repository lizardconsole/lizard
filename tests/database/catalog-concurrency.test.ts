import { describe, it, expect } from "vitest";
import { mapWithConcurrency } from "@/lib/concurrency";
import { CATALOG_INTROSPECT_CONCURRENCY } from "@/config";

describe("mapWithConcurrency", () => {
  it("never exceeds the configured concurrency across a large fleet", async () => {
    // The guard that matters at microservice-per-database scale: a thousand
    // connections must not open a thousand sockets in one tick.
    const items = Array.from({ length: 1_000 }, (_, i) => i);
    let inFlight = 0;
    let peak = 0;
    const seen = await mapWithConcurrency(items, CATALOG_INTROSPECT_CONCURRENCY, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 0));
      inFlight--;
      return n * 2;
    });
    expect(peak).toBeLessThanOrEqual(CATALOG_INTROSPECT_CONCURRENCY);
    expect(seen).toHaveLength(1_000);
    expect(seen[999]).toBe(1_998);
  });

  it("keeps results aligned with inputs despite out-of-order completion", async () => {
    // Earlier entries finish last, so a naive push-as-you-finish scrambles
    // these — and callers match connections to catalogs positionally.
    const out = await mapWithConcurrency([30, 5, 20, 1, 15], 4, async (ms) => {
      await new Promise((r) => setTimeout(r, ms));
      return `v${ms}`;
    });
    expect(out).toEqual(["v30", "v5", "v20", "v1", "v15"]);
  });

  it("runs every item even when there are fewer than the concurrency limit", async () => {
    const out = await mapWithConcurrency([1, 2], 8, async (n) => n + 1);
    expect(out).toEqual([2, 3]);
  });

  it("handles an empty fleet without spawning workers", async () => {
    expect(await mapWithConcurrency([], CATALOG_INTROSPECT_CONCURRENCY, async () => 1)).toEqual([]);
  });
});
