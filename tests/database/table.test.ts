import { describe, it, expect } from "vitest";
import { Table } from "@/lib/data/table";
import { postgresDialect } from "@/app/api/database/postgres/dialect";
import type { ColumnInfo, SchemaTable } from "@/lib/types";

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

const rawTable = (columns: ColumnInfo[]): SchemaTable =>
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
  }) as SchemaTable;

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
