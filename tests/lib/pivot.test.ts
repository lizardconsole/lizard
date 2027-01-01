import { describe, it, expect } from "vitest";
import { pivotResult } from "@/lib/charts/pivot";
import type { QueryResult } from "@/lib/types";

const RESULT: QueryResult = {
  columns: [
    { name: "region", type: "text" },
    { name: "status", type: "text" },
    { name: "total", type: "numeric" },
  ],
  rows: [
    { region: "north", status: "paid", total: 10 },
    { region: "north", status: "paid", total: 5 },
    { region: "north", status: "open", total: 2 },
    { region: "south", status: "open", total: 7 },
    { region: null, status: "paid", total: 1 },
  ],
  rowCount: 5,
  truncated: false,
  duration: 0,
};

describe("pivotResult", () => {
  it("sums values into one column per column value", () => {
    const out = pivotResult(RESULT, { kind: "pivot", rowField: "region", columnField: "status", valueField: "total", aggregate: "sum" });
    expect(out.columns.map((c) => c.name)).toEqual(["region", "paid", "open"]);
    expect(out.rows).toEqual([
      { region: "north", paid: 15, open: 2 },
      { region: "south", paid: null, open: 7 },
      { region: null, paid: 1, open: null },
    ]);
    expect(out.rowCount).toBe(3);
  });

  it("counts rows when no value column is picked", () => {
    const out = pivotResult(RESULT, { kind: "pivot", rowField: "region", aggregate: "sum" });
    expect(out.columns.map((c) => c.name)).toEqual(["region", "Total"]);
    expect(out.rows[0]).toEqual({ region: "north", Total: 3 });
  });

  it("supports avg, min and max", () => {
    const base = { kind: "pivot", rowField: "region", valueField: "total" } as const;
    expect(pivotResult(RESULT, { ...base, aggregate: "avg" }).rows[0]).toEqual({ region: "north", Total: 17 / 3 });
    expect(pivotResult(RESULT, { ...base, aggregate: "min" }).rows[0]).toEqual({ region: "north", Total: 2 });
    expect(pivotResult(RESULT, { ...base, aggregate: "max" }).rows[0]).toEqual({ region: "north", Total: 10 });
  });
});
