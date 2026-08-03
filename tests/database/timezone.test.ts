import { describe, it, expect } from "vitest";
import { resolveTimezone } from "@/lib/timezone";
import { cacheKeyFor } from "@/lib/query-cache";
import { DEFAULT_TIMEZONE } from "@/config";

// The value arrives in a client-set cookie and ends up as the argument to a
// session `SET TIME ZONE`, so it is untrusted input on its way to the database.
describe("resolveTimezone", () => {
  it("accepts a real IANA zone", () => {
    expect(resolveTimezone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(resolveTimezone("America/New_York")).toBe("America/New_York");
    expect(resolveTimezone("UTC")).toBe("UTC");
  });

  it("trims surrounding whitespace", () => {
    expect(resolveTimezone("  Europe/London  ")).toBe("Europe/London");
  });

  it("falls back to UTC for anything unrecognised", () => {
    expect(resolveTimezone("Mars/Olympus")).toBe(DEFAULT_TIMEZONE);
    expect(resolveTimezone("")).toBe(DEFAULT_TIMEZONE);
    expect(resolveTimezone(null)).toBe(DEFAULT_TIMEZONE);
    expect(resolveTimezone(undefined)).toBe(DEFAULT_TIMEZONE);
  });

  it("rejects an injection attempt rather than forwarding it", () => {
    // The statement is parameterized as well, but a value that reaches the
    // database at all should be one we recognise.
    expect(resolveTimezone("UTC'; DROP TABLE users; --")).toBe(DEFAULT_TIMEZONE);
  });
});

// Timezone changes what a query returns — timestamptz renders in it, and a
// whole-day range resolves against it — so two zones must not share an entry.
describe("query cache key", () => {
  const req = {
    target: "single" as const,
    connections: ["orders"],
    sql: "select * from orders",
    dialect: "postgres" as const,
  };

  it("separates results computed in different zones", () => {
    expect(cacheKeyFor(req, ["c1"], "Asia/Kolkata")).not.toBe(cacheKeyFor(req, ["c1"], "UTC"));
  });

  it("still reuses an entry within the same zone", () => {
    expect(cacheKeyFor(req, ["c1"], "UTC")).toBe(cacheKeyFor(req, ["c1"], "UTC"));
  });
});
