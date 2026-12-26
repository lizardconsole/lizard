import { describe, it, expect } from "vitest";
import { rangeToUtc } from "@/lib/timezone";

const NOW = new Date("2026-12-20T06:30:00Z");

describe("rangeToUtc", () => {
  it("resolves relative presets in the user's timezone", () => {
    expect(rangeToUtc({ from: "now/d", to: "now" }, "Asia/Kolkata", NOW)).toEqual({
      from: "2026-12-19 18:30:00",
      to: "2026-12-20 06:30:59",
    });
    expect(rangeToUtc({ from: "now-6M", to: "now" }, "UTC", NOW).from).toBe("2026-06-20 06:30:00");
  });

  it("treats typed dates as whole days and times as whole minutes", () => {
    expect(rangeToUtc({ from: "2026-12-01", to: "2026-12-02" }, "Asia/Kolkata", NOW)).toEqual({
      from: "2026-11-30 18:30:00",
      to: "2026-12-02 18:29:59",
    });
    expect(rangeToUtc({ from: "2026-12-01 10:15", to: "2026-12-01 10:15" }, "UTC", NOW)).toEqual({
      from: "2026-12-01 10:15:00",
      to: "2026-12-01 10:15:59",
    });
  });

  it("leaves an open end empty and rejects garbage", () => {
    expect(rangeToUtc({ from: "", to: "now" }, "UTC", NOW).from).toBe("");
    expect(() => rangeToUtc({ from: "yesterday", to: "" }, "UTC", NOW)).toThrow(/Invalid date/);
  });
});
