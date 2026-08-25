import { describe, it, expect } from "vitest";
import { autocompleteSuggestSql } from "@/lib/dashboard-variables";

describe("autocompleteSuggestSql", () => {
  it("drops an optional block referencing ${q} while the search text is empty", () => {
    const sql = "SELECT id, name FROM customers [[ WHERE name ILIKE '${q}%' ]]";
    expect(autocompleteSuggestSql(sql, "")).toBe("SELECT id, name FROM customers ");
  });

  it("keeps the block and splices the search text into ${q} once it isn't empty", () => {
    const sql = "SELECT id, name FROM customers [[ WHERE name ILIKE '${q}%' ]]";
    expect(autocompleteSuggestSql(sql, "ada")).toBe("SELECT id, name FROM customers  WHERE name ILIKE 'ada%' ");
  });

  it("leaves SQL with no [[ ]] block untouched either way", () => {
    const sql = "SELECT id, name FROM customers";
    expect(autocompleteSuggestSql(sql, "")).toBe(sql);
    expect(autocompleteSuggestSql(sql, "ada")).toBe(sql);
  });
});
