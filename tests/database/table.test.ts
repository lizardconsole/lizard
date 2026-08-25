import { describe, it, expect } from "vitest";
import { Table } from "@/lib/data/table";
import { postgresDialect } from "@/app/api/database/postgres/dialect";
import type { ColumnInfo, TableInfo } from "@/lib/types";

const col = (name: string, extra: Partial<ColumnInfo> = {}): ColumnInfo =>
  ({
    name,
    dataType: "text",
    udtName: "text",
    nullable: true,
    default: null,
    isGenerated: false,
    ordinal: 0,
    comment: null,
    enumValues: null,
    enumSchema: null,
    arrayElementEnumSchema: null,
    maxLength: null,
    numeric: null,
    ...extra,
  }) as ColumnInfo;

const rawTable = (columns: ColumnInfo[]): TableInfo =>
  ({
    schema: "public",
    name: "events",
    kind: "table",
    comment: null,
    rowEstimate: 0,
    columns,
    primaryKey: ["id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
  }) as TableInfo;

describe("Table/Column — dialect binding", () => {
  it("renders a real column as a quoted identifier", () => {
    const table = new Table(rawTable([col("id")]), postgresDialect);
    expect(table.column("id").ref()).toBe('"id"');
    expect(table.column("id").ref("t")).toBe('t."id"');
  });

  it("renders a virtual column as a parenthesized expression", () => {
    const expr = "CONCAT_WS(' ', first_name, last_name)";
    const table = new Table(rawTable([col(expr, { virtual: true, isGenerated: true })]), postgresDialect);
    expect(table.column(expr).ref()).toBe(`(${expr})`);
    expect(table.column(expr).toSelect()).toBe(`(${expr}) AS "${expr}"`);
  });

  it("column() throws for an unknown name; findColumn() returns undefined", () => {
    const table = new Table(rawTable([col("id")]), postgresDialect);
    expect(() => table.column("nope")).toThrow(/Unknown column/);
    expect(table.findColumn("nope")).toBeUndefined();
  });

  // Regression: resolveTable() used to call getDialect(conn.engine)
  // unconditionally, which throws "SQL dialect \"mongo\" is not supported
  // yet" for Mongo connections before the caller ever got a chance to branch
  // away to the mongo-specific code path — breaking every browse route
  // against a Mongo connection. A Table for Mongo must construct cleanly
  // with a null dialect (matching Driver.dialect: Dialect | null in
  // app/api/database/registry.ts), since the mongo data path never calls
  // .ref()/.toSelect() on it.
  it("constructs cleanly with a null dialect (Mongo has no SQL dialect)", () => {
    const table = new Table(rawTable([col("_id")]), null);
    expect(table.columns.map((c) => c.name)).toEqual(["_id"]);
    expect(table.column("_id").name).toBe("_id");
  });

  it("only fails on an actual attempt to SQL-render a Mongo (dialect-less) column", () => {
    const table = new Table(rawTable([col("_id")]), null);
    expect(() => table.column("_id").ref()).toThrow(/no SQL dialect/);
    expect(() => table.column("_id").toSelect()).toThrow(/no SQL dialect/);
  });
});
