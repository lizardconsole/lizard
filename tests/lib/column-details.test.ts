import { describe, it, expect } from "vitest";
import { describeColumn } from "@/lib/introspect/column-details";
import { buildRelations } from "@/lib/introspect/relations";
import type { ColumnInfo, ConnectionCatalog, TableInfo, VirtualFk } from "@/lib/types";

function column(name: string): ColumnInfo {
  return {
    name,
    dataType: "integer",
    udtName: "int4",
    nullable: false,
    default: null,
    isGenerated: false,
    ordinal: 1,
    comment: null,
    enumValues: null,
    enumSchema: null,
    arrayElementEnumSchema: null,
    maxLength: null,
    numeric: null,
  };
}

function table(name: string, patch: Partial<TableInfo>): TableInfo {
  return {
    name,
    kind: "table",
    comment: null,
    rowEstimate: 0,
    columns: [],
    primaryKey: [],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
    ...patch,
  };
}

const orders = table("orders", {
  columns: [column("id"), column("customer_id"), column("status")],
  primaryKey: ["id", "customer_id"],
  uniqueConstraints: [["customer_id", "status"], ["id"]],
  checkConstraints: [
    { name: "status_ok", expression: "status IN ('open','closed')", inColumn: "status", inValues: ["open", "closed"] },
    { name: "id_positive", expression: "id > 0", inColumn: null, inValues: null },
  ],
  indexes: [
    { name: "orders_pkey", columns: ["id", "customer_id"], unique: true, primary: true, method: "btree", partial: false },
    { name: "orders_status_idx", columns: ["status"], unique: false, primary: false, method: "btree", partial: true },
  ],
  foreignKeys: [
    {
      constraintName: "orders_customer_fk",
      columns: ["customer_id"],
      referencedSchema: "public",
      referencedTable: "customers",
      referencedColumns: ["id"],
    },
  ],
});

const customers = table("customers", { columns: [column("id")], primaryKey: ["id"] });

const lines = table("order_lines", {
  foreignKeys: [
    {
      constraintName: "lines_order_fk",
      columns: ["order_id"],
      referencedSchema: "public",
      referencedTable: "orders",
      referencedColumns: ["id"],
    },
  ],
});

const schemaTables = [orders, customers, lines];

const virtualFk: VirtualFk = {
  id: "v1",
  fromConnection: "c1",
  fromSchema: "public",
  fromTable: "orders",
  toConnection: "c1",
  toSchema: "public",
  toTable: "customers",
  pairs: [{ from: "customer_id", to: "id" }],
  constants: [],
  label: null,
  joinHint: null,
};

const catalog: ConnectionCatalog = {
  connectionId: "c1",
  connectionName: "shop",
  engine: "postgres",
  database: "shop",
  schemas: [{ name: "public", tables: schemaTables }],
  fetchedAt: "",
};

function details(table: TableInfo, columnName: string, virtualFks: VirtualFk[] = []) {
  const relations = buildRelations(catalog, "public", virtualFks);
  return describeColumn({ table, schema: "public", column: columnName, connectionId: "c1", relations });
}

describe("describeColumn", () => {
  it("reports the whole composite key for a column that belongs to it", () => {
    expect(details(orders, "customer_id").primaryKey).toEqual(["id", "customer_id"]);
    expect(details(orders, "status").primaryKey).toBeNull();
  });

  it("lists only the unique constraints that contain the column", () => {
    expect(details(orders, "status").uniqueConstraints).toEqual([["customer_id", "status"]]);
    expect(details(orders, "id").uniqueConstraints).toEqual([["id"]]);
  });

  it("matches check constraints by their column or by a name in the expression", () => {
    expect(details(orders, "status").checks.map((c) => c.name)).toEqual(["status_ok"]);
    expect(details(orders, "id").checks.map((c) => c.name)).toEqual(["id_positive"]);
    expect(details(orders, "customer_id").checks).toEqual([]);
  });

  it("lists indexes that include the column", () => {
    expect(details(orders, "id").indexes.map((i) => i.name)).toEqual(["orders_pkey"]);
    expect(details(orders, "status").indexes.map((i) => i.name)).toEqual(["orders_status_idx"]);
  });

  it("finds outgoing and incoming foreign keys for the right column", () => {
    expect(details(orders, "customer_id").outgoing.map((r) => r.name)).toEqual(["orders_customer_fk"]);
    expect(details(orders, "status").outgoing).toEqual([]);

    const incoming = details(orders, "id").incoming;
    expect(incoming.map((r) => `${r.from.table}:${r.name}`)).toEqual(["order_lines:lines_order_fk"]);
    expect(details(orders, "status").incoming).toEqual([]);
  });

  it("finds virtual foreign keys on either end of the pair", () => {
    const outgoing = details(orders, "customer_id", [virtualFk]).outgoing.filter((r) => r.virtualId);
    expect(outgoing.map((r) => r.virtualId)).toEqual(["v1"]);
    expect(details(orders, "status", [virtualFk]).outgoing).toEqual([]);
    const incoming = details(customers, "id", [virtualFk]).incoming.filter((r) => r.virtualId);
    expect(incoming.map((r) => r.from.table)).toEqual(["orders"]);
  });

  it("expands a pattern virtual relationship to every matching table, with $schema resolved", () => {
    const pattern: VirtualFk = { ...virtualFk, id: "v2", fromSchema: "*", fromTable: "order*", toSchema: "$schema" };
    const relations = buildRelations(catalog, "public", [pattern]);
    expect(relations.filter((r) => r.virtualId === "v2").map((r) => `${r.from.table}>${r.to.schema}.${r.to.table}`)).toEqual([
      "orders>public.customers",
      "order_lines>public.customers",
    ]);
  });
});
