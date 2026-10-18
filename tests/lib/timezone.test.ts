import { describe, it, expect } from "vitest";
import { toUtcOffset } from "@/lib/timezone";

describe("toUtcOffset", () => {
  const winter = new Date("2026-01-15T12:00:00Z");

  it("formats a zero offset as +00:00, not Z, so MySQL accepts it", () => {
    expect(toUtcOffset("UTC", winter)).toBe("+00:00");
    expect(toUtcOffset("Europe/London", winter)).toBe("+00:00");
  });

  it("formats non-zero offsets with sign and minutes", () => {
    expect(toUtcOffset("Asia/Kolkata", winter)).toBe("+05:30");
    expect(toUtcOffset("America/New_York", winter)).toBe("-05:00");
  });
});
