import { describe, it, expect } from "vitest";
import { buildFilterClause } from "@/lib/data/filters";
import { postgresDialect } from "@/app/api/database/postgres/dialect";
import type { TableInfo } from "@/lib/types";

const col = (name: string, udtName: string) => ({
  name,
  udtName,
  nullable: false,
  maxLength: null,
  isPrimaryKey: false,
  defaultValue: null,
});

const table = {
  name: "orders",
  schema: "public",
  columns: [col("created_at", "timestamptz"), col("due_on", "date"), col("note", "text")],
} as unknown as TableInfo;

const clause = (column: string, op: string, extra: Record<string, unknown>) =>
  buildFilterClause(table, [{ column, op, ...extra }] as never[], "and", postgresDialect);

// A timestamp column filtered by a bare date means that whole day. The trap
// this exists to close: `created_at = '2026-08-02'` compares against midnight
// and matches nothing, because every real row carries a time.
describe("whole-day semantics on timestamp columns", () => {
  it("expands an equality on a bare date into that day's half-open range", () => {
    const { clause: sql, values } = clause("created_at", "eq", { value: "2026-08-02" });
    expect(sql).toContain(">=");
    expect(sql).toContain("<");
    expect(sql).not.toContain(" = ");
    expect(values).toEqual(["2026-08-02 00:00:00", "2026-08-03 00:00:00"]);
  });

  it("leaves an equality alone once a time is given", () => {
    const { clause: sql, values } = clause("created_at", "eq", { value: "2026-08-02 09:30" });
    expect(sql).toContain(" = ");
    expect(values).toEqual(["2026-08-02 09:30"]);
  });

  it("reads each between bound independently", () => {
    // Bare start → from that day's first instant. Bare end → through its last,
    // expressed half-open so the final day is included whole.
    const { values } = clause("created_at", "between", { value: "2026-08-02", value2: "2026-08-04" });
    expect(values).toEqual(["2026-08-02 00:00:00", "2026-08-05 00:00:00"]);
  });

  it("honours a time on one bound and a bare date on the other", () => {
    const { values } = clause("created_at", "between", { value: "2026-08-02 09:00", value2: "2026-08-04" });
    expect(values).toEqual(["2026-08-02 09:00", "2026-08-05 00:00:00"]);
  });

  it("keeps a plain BETWEEN when both bounds carry times", () => {
    const { clause: sql } = clause("created_at", "between", {
      value: "2026-08-02 09:00",
      value2: "2026-08-04 17:00",
    });
    expect(sql).toContain("BETWEEN");
  });

  // "after the 2nd" excludes all of the 2nd; "on or before the 2nd" includes
  // all of it. Both bounds move to the far edge of the day, or the day gets
  // cut in half at midnight.
  it("moves 'after' past the end of the named day", () => {
    const { clause: sql, values } = clause("created_at", "gt", { value: "2026-08-02" });
    expect(sql).toContain(">=");
    expect(values).toEqual(["2026-08-03 00:00:00"]);
  });

  it("moves 'on or before' to the end of the named day", () => {
    const { clause: sql, values } = clause("created_at", "lte", { value: "2026-08-02" });
    expect(sql).toContain("<");
    expect(sql).not.toContain("<=");
    expect(values).toEqual(["2026-08-03 00:00:00"]);
  });

  it("leaves 'on or after' and 'before' at the day's start", () => {
    expect(clause("created_at", "gte", { value: "2026-08-02" }).values).toEqual(["2026-08-02 00:00:00"]);
    expect(clause("created_at", "lt", { value: "2026-08-02" }).values).toEqual(["2026-08-02 00:00:00"]);
  });

  it("rolls over month and year boundaries", () => {
    expect(clause("created_at", "eq", { value: "2026-08-31" }).values).toEqual([
      "2026-08-31 00:00:00",
      "2026-09-01 00:00:00",
    ]);
    expect(clause("created_at", "eq", { value: "2026-12-31" }).values).toEqual([
      "2026-12-31 00:00:00",
      "2027-01-01 00:00:00",
    ]);
    // Leap day — a naive +1 on the date string would produce 2028-02-30.
    expect(clause("created_at", "eq", { value: "2028-02-28" }).values).toEqual([
      "2028-02-28 00:00:00",
      "2028-02-29 00:00:00",
    ]);
  });
});

describe("non-timestamp columns are untouched", () => {
  it("leaves a plain date column as a straight equality", () => {
    // A `date` column has no time component, so there's no day to expand into.
    const { clause: sql, values } = clause("due_on", "eq", { value: "2026-08-02" });
    expect(sql).toContain(" = ");
    expect(values).toEqual(["2026-08-02"]);
  });

  it("leaves a text column that happens to look like a date alone", () => {
    const { clause: sql } = clause("note", "eq", { value: "2026-08-02" });
    expect(sql).toContain(" = ");
  });
});
