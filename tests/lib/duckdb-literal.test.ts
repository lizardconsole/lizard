import { describe, it, expect } from "vitest";
import { toDuckDBLiteral } from "@/lib/federation/duckdb-literal";

describe("toDuckDBLiteral", () => {
  it("renders scalars", () => {
    expect(toDuckDBLiteral(null)).toBe("NULL");
    expect(toDuckDBLiteral(undefined)).toBe("NULL");
    expect(toDuckDBLiteral(true)).toBe("TRUE");
    expect(toDuckDBLiteral(false)).toBe("FALSE");
    expect(toDuckDBLiteral(42)).toBe("42");
    expect(toDuckDBLiteral(-3.5)).toBe("-3.5");
    expect(toDuckDBLiteral(9007199254740993n)).toBe("9007199254740993");
  });

  it("escapes strings so they can't break out of the literal", () => {
    expect(toDuckDBLiteral("it's")).toBe("'it''s'");
    expect(toDuckDBLiteral("'); DROP TABLE t; --")).toBe("'''); DROP TABLE t; --'");
  });

  it("renders dates as UTC timestamps and arrays as lists", () => {
    expect(toDuckDBLiteral(new Date("2026-10-29T10:00:00Z"))).toBe("TIMESTAMPTZ '2026-10-29T10:00:00.000Z'");
    expect(toDuckDBLiteral([1, "a", null])).toBe("[1, 'a', NULL]");
  });

  it("refuses values it can't represent faithfully", () => {
    expect(() => toDuckDBLiteral(Number.NaN)).toThrow(/NaN/);
    expect(() => toDuckDBLiteral(Infinity)).toThrow(/Infinity/);
    expect(() => toDuckDBLiteral(new Date("nope"))).toThrow(/invalid date/);
    expect(() => toDuckDBLiteral({ a: 1 })).toThrow(/Unsupported/);
    expect(() => toDuckDBLiteral(Buffer.from("x"))).toThrow(/Unsupported/);
  });
});
