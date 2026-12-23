import { describe, it, expect } from "vitest";
import { resolveCatalogTable } from "@/lib/introspect/catalog-table";
import type { ColumnInfo, ColumnOverride, TableInfo, TableOverride } from "@/lib/types";

function column(name: string, patch: Partial<ColumnInfo> = {}): ColumnInfo {
  return {
    name,
    dataType: "text",
    udtName: "text",
    nullable: true,
    default: null,
    isGenerated: false,
    ordinal: 1,
    comment: null,
    enumValues: null,
    enumSchema: null,
    arrayElementEnumSchema: null,
    maxLength: null,
    numeric: null,
    ...patch,
  };
}

const orders: TableInfo = {
  name: "orders",
  kind: "table",
  comment: null,
  rowEstimate: 0,
  columns: [
    column("id", { dataType: "integer", udtName: "int4", nullable: false, ordinal: 1 }),
    column("status", { ordinal: 2, comment: "Order state" }),
    column("updated_at", { dataType: "timestamp", udtName: "timestamp", ordinal: 3 }),
  ],
  primaryKey: [],
  foreignKeys: [],
  uniqueConstraints: [],
  checkConstraints: [],
  indexedColumns: [],
  indexes: [],
};

function columnOverride(column: string, patch: Partial<ColumnOverride>): ColumnOverride {
  return {
    id: column,
    connectionId: "c1",
    schema: null,
    table: "orders",
    column,
    label: null,
    widget: null,
    hidden: false,
    hiddenInGrid: false,
    showOnCard: false,
    readonly: false,
    redacted: false,
    sortOrder: null,
    help: null,
    options: null,
    extra: { virtual: false },
    ...patch,
  };
}

const tableOverride: TableOverride = {
  connectionId: "c1",
  schema: null,
  table: "orders",
  hidden: true,
  displayColumn: "status",
  label: "Customer orders",
  note: null,
  primaryKey: ["id"],
  searchable: false,
  defaultSort: null,
  defaultSortDir: null,
  tags: ["sales"],
};

describe("resolveCatalogTable", () => {
  it("drops the schema and foreign keys, and leaves labels null without overrides", () => {
    const table = resolveCatalogTable(orders, "mysql", null, []);
    expect(table).not.toHaveProperty("schema");
    expect(table).not.toHaveProperty("foreignKeys");
    expect(table.label).toBeNull();
    expect(table.columns.map((c) => c.label)).toEqual([null, null, null]);
    expect(table.columns[1]!.help).toBe("Order state");
    expect(table.updatedAtColumn).toBe("updated_at");
    expect(table.hasRealKey).toBe(false);
  });

  it("applies table and column overrides as plain fields", () => {
    const table = resolveCatalogTable(orders, "mysql", tableOverride, [
      columnOverride("status", { label: "State", widget: "badge", hidden: true, sortOrder: 0 }),
    ]);
    expect(table).toMatchObject({ label: "Customer orders", hidden: true, searchable: false, displayColumn: "status", tags: ["sales"] });
    expect(table.primaryKey).toEqual(["id"]);
    expect(table.columns[0]).toMatchObject({ name: "status", label: "State", widget: "badge", hidden: true });
  });

  it("keeps the real primary key over a configured one", () => {
    const table = resolveCatalogTable({ ...orders, primaryKey: ["status"] }, "postgres", tableOverride, []);
    expect(table.primaryKey).toEqual(["status"]);
    expect(table.hasRealKey).toBe(true);
  });

  it("adds virtual columns from overrides", () => {
    const table = resolveCatalogTable(orders, "mysql", null, [columnOverride("total", { extra: { virtual: true } })]);
    expect(table.columns.map((c) => c.name)).toContain("total");
  });
});
