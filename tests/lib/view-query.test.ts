import { describe, it, expect } from "vitest";
import type { QueryResult } from "@/lib/types";
import { applyViewStateLocally, buildViewShape, EMPTY_VIEW_STATE, type ViewQueryState } from "@/lib/data/view-query";
import { guardSql } from "@/lib/guard/guard";
import { postgresDialect } from "@/app/api/database/postgres/dialect";
import { mysqlDialect } from "@/app/api/database/mysql/dialect";

const columns = [
  { name: "name", type: "text" },
  { name: "amount", type: "integer" },
  { name: "created_at", type: "timestamptz" },
];

function state(patch: Partial<ViewQueryState>): ViewQueryState {
  return { ...EMPTY_VIEW_STATE, ...patch };
}

describe("buildViewShape", () => {
  it("returns an empty shape when nothing is set", () => {
    expect(buildViewShape(EMPTY_VIEW_STATE, columns, postgresDialect)).toEqual({ shape: {}, params: [] });
  });

  it("binds every value as a parameter and quotes identifiers", () => {
    const { shape, params } = buildViewShape(
      state({ filters: { combinator: "and", conditions: [{ column: "amount", op: "gt", value: 10 }] } }),
      columns,
      postgresDialect,
    );
    expect(shape.where).toBe(`(("amount" > $1))`);
    expect(params).toEqual([10]);
  });

  it("joins conditions with the combinator and ANDs the search across all columns", () => {
    const { shape, params } = buildViewShape(
      state({
        filters: {
          combinator: "or",
          conditions: [
            { column: "name", op: "contains", value: "50%" },
            { column: "amount", op: "null" },
          ],
        },
        search: "acme",
      }),
      columns,
      postgresDialect,
    );
    expect(shape.where).toBe(
      `(("name"::text ILIKE $1) OR ("amount" IS NULL)) AND ("name"::text ILIKE $2 OR "amount"::text ILIKE $3 OR "created_at"::text ILIKE $4)`,
    );
    expect(params).toEqual(["%50\\%%", "%acme%", "%acme%", "%acme%"]);
  });

  it("expands a date-only equality on a timestamp column to the whole day", () => {
    const { shape, params } = buildViewShape(
      state({ filters: { combinator: "and", conditions: [{ column: "created_at", op: "eq", value: "2026-11-03" }] } }),
      columns,
      postgresDialect,
    );
    expect(shape.where).toBe(`((("created_at" >= $1 AND "created_at" < $2)))`);
    expect(params).toHaveLength(2);
  });

  it("ignores unknown columns, incomplete conditions and unsupported ops", () => {
    const { shape } = buildViewShape(
      state({
        filters: {
          combinator: "and",
          conditions: [
            { column: "nope", op: "eq", value: 1 },
            { column: "name", op: "eq", value: "" },
            { column: "name", op: "jsonbcontains", value: "{}" },
          ],
        },
        sort: { column: "nope", dir: "asc" },
      }),
      columns,
      postgresDialect,
    );
    expect(shape).toEqual({});
  });

  it("skips columns whose name appears more than once in the result", () => {
    const joined = [{ name: "id", type: "integer" }, { name: "id", type: "integer" }, ...columns.slice(0, 1)];
    const { shape } = buildViewShape(
      state({
        filters: { combinator: "and", conditions: [{ column: "id", op: "eq", value: 1 }] },
        search: "x",
        sort: { column: "id", dir: "asc" },
      }),
      joined,
      postgresDialect,
    );
    expect(shape).toEqual({ where: `("name"::text ILIKE $1)` });
  });

  it("includes the whole end day when a timestamp 'between' uses dates", () => {
    const { shape, params } = buildViewShape(
      state({
        filters: { combinator: "and", conditions: [{ column: "created_at", op: "between", value: "2026-11-01", value2: "2026-11-03" }] },
      }),
      columns,
      postgresDialect,
    );
    expect(shape.where).toBe(`((("created_at" >= $1 AND "created_at" < $2)))`);
    expect(params).toHaveLength(2);
    expect(String(params[1])).toContain("2026-11-04");
  });

  it("orders by a known column with the dialect's quoting", () => {
    expect(buildViewShape(state({ sort: { column: "amount", dir: "desc" } }), columns, mysqlDialect).shape).toEqual({
      orderBy: "`amount` DESC",
    });
  });

  it("drops into the guard wrapper before the row limit", () => {
    const { shape } = buildViewShape(
      state({
        filters: { combinator: "and", conditions: [{ column: "amount", op: "gte", value: 1 }] },
        sort: { column: "name", dir: "asc" },
      }),
      columns,
      postgresDialect,
    );
    const { wrappedSql } = guardSql("SELECT * FROM orders", "postgres", { maxRows: 10, shape });
    expect(wrappedSql).toBe(`SELECT * FROM (\nSELECT * FROM orders\n) AS _lizard_q WHERE (("amount" >= $1)) ORDER BY "name" ASC LIMIT 10`);
  });
});

describe("applyViewStateLocally", () => {
  const result: QueryResult = {
    columns,
    rows: [
      { name: "Acme", amount: 30, created_at: null },
      { name: "Globex", amount: 5, created_at: null },
      { name: "Initech", amount: null, created_at: null },
    ],
    rowCount: 3,
    truncated: false,
    durationMs: 1,
    connections: ["m"],
    sql: "",
  };

  it("filters, searches and sorts rows in memory", () => {
    const out = applyViewStateLocally(
      result,
      state({ filters: { combinator: "and", conditions: [{ column: "amount", op: "notnull" }] }, sort: { column: "amount", dir: "asc" } }),
    );
    expect(out.rows.map((r) => r.name)).toEqual(["Globex", "Acme"]);
    expect(out.rowCount).toBe(2);
    expect(applyViewStateLocally(result, state({ search: "glob" })).rows.map((r) => r.name)).toEqual(["Globex"]);
  });

  it("supports any-of matching", () => {
    const out = applyViewStateLocally(
      result,
      state({
        filters: {
          combinator: "or",
          conditions: [
            { column: "amount", op: "gt", value: 20 },
            { column: "name", op: "startswith", value: "ini" },
          ],
        },
      }),
    );
    expect(out.rows.map((r) => r.name)).toEqual(["Acme", "Initech"]);
  });
});
