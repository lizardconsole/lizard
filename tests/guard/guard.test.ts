import { describe, it, expect } from "vitest";
import { guardSql, GuardError, MAX_ROWS } from "@/lib/guard/guard";

describe("guardSql", () => {
  it("wraps every query in an outer LIMIT", () => {
    const g = guardSql("SELECT * FROM huge_table", "postgres");
    expect(g.wrappedSql).toContain(`LIMIT ${MAX_ROWS + 1}`);
    expect(g.wrappedSql.startsWith("SELECT * FROM (")).toBe(true);
  });

  it("strips trailing semicolons before wrapping", () => {
    const g = guardSql("SELECT 1;", "postgres");
    expect(g.cleanSql).toBe("SELECT 1");
  });

  it("rejects empty input", () => {
    expect(() => guardSql("", "postgres")).toThrow(GuardError);
    expect(() => guardSql(";;;", "postgres")).toThrow(GuardError);
    expect(() => guardSql("   ", "postgres")).toThrow(GuardError);
  });

  it("passes single statements through unmodified — write protection lives in the DB transaction/DuckDB attach, not here", () => {
    expect(guardSql("DELETE FROM users", "postgres").cleanSql).toBe("DELETE FROM users");
  });

  it("rejects multiple statements", () => {
    expect(() => guardSql("SELECT * FROM t; SELECT 2", "postgres")).toThrow(GuardError);
    expect(() => guardSql("SELECT 1) _x; COMMIT; DELETE FROM users; SELECT * FROM (SELECT 1", "postgres")).toThrow(GuardError);
    expect(() => guardSql("SELECT 1;\n;SELECT 2;", "mysql")).toThrow(GuardError);
  });
});
