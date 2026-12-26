import { describe, it, expect } from "vitest";
import { humanize } from "@/lib/introspect/heuristics";

describe("humanize.bytes", () => {
  it("formats bytes with the largest fitting unit", () => {
    expect(humanize.bytes(0)).toBe("0 B");
    expect(humanize.bytes(1023)).toBe("1023 B");
    expect(humanize.bytes(1536)).toBe("1.5 KB");
    expect(humanize.bytes(340 * 1024 * 1024)).toBe("340 MB");
    expect(humanize.bytes(2.25 * 1024 ** 3)).toBe("2.3 GB");
  });

  it("moves up a unit when rounding reaches the next one", () => {
    expect(humanize.bytes(1024 * 1024 - 1)).toBe("1.0 MB");
    expect(humanize.bytes(1024 ** 3 - 1)).toBe("1.0 GB");
    expect(humanize.bytes(10_199)).toBe("10 KB");
  });
});

describe("humanize.duration", () => {
  it("formats milliseconds with the largest fitting unit", () => {
    expect(humanize.duration(0)).toBe("0 milliseconds");
    expect(humanize.duration(5)).toBe("5 milliseconds");
    expect(humanize.duration(1_000)).toBe("1 second");
    expect(humanize.duration(90_000)).toBe("1.5 minutes");
    expect(humanize.duration(3_600_000)).toBe("1 hour");
    expect(humanize.duration(30 * 86_400_000)).toBe("30 days");
  });

  it("moves up a unit when rounding reaches the next one", () => {
    expect(humanize.duration(3_599_000)).toBe("1 hour");
    expect(humanize.duration(86_399_000)).toBe("1 day");
    expect(humanize.duration(1_800_000)).toBe("30 minutes");
    expect(humanize.duration(999)).toBe("1 second");
    expect(humanize.duration(900)).toBe("900 milliseconds");
  });
});
