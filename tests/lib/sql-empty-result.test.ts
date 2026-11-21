import { describe, it, expect } from "vitest";
import { literalComparisons } from "@/app/api/ai/sql-empty-result";

describe("literalComparisons", () => {
  it("finds equality and IN comparisons with string literals", () => {
    const sql = `SELECT * FROM public.customers c WHERE c.country = 'India' AND "status" IN ('Open', 'it''s') AND id = 5`;
    expect(literalComparisons(sql)).toEqual([
      { column: "country", literal: "'India'" },
      { column: "status", literal: "'Open'" },
      { column: "status", literal: "'it''s'" },
    ]);
  });

  it("ignores numeric comparisons and other operators", () => {
    expect(literalComparisons("SELECT * FROM t WHERE a > 'x' AND b LIKE 'y%' AND c = 3")).toEqual([]);
  });
});
