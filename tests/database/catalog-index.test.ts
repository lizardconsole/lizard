import { describe, it, expect } from "vitest";
import { catalogIndex, findSchemaIn, findTableIn, incomingFksFor, connectionIndex } from "@/lib/introspect/catalog-index";
import { incomingForeignKeys } from "@/lib/introspect/foreign-keys";
import type { Catalog, ConnectionCatalog, SchemaTable, TableInfo, VirtualFk } from "@/lib/types";

function table(schema: string | null, name: string, over: Partial<SchemaTable> = {}): SchemaTable {
  return {
    schema,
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
    ...over,
  };
}

function fk(columns: string[], refSchema: string, refTable: string, refColumns: string[]) {
  return {
    constraintName: `${refTable}_fk`,
    columns,
    referencedSchema: refSchema,
    referencedTable: refTable,
    referencedColumns: refColumns,
  };
}

function connection(name: string, tables: SchemaTable[], over: Partial<ConnectionCatalog> = {}): ConnectionCatalog {
  const bySchema = new Map<string | null, TableInfo[]>();
  for (const t of tables) bySchema.set(t.schema, [...(bySchema.get(t.schema) ?? []), t]);
  return {
    connectionId: `${name}-id`,
    connectionName: name,
    engine: "postgres",
    database: name,
    schemas: [...bySchema.entries()].map(([schemaName, ts]) => ({ name: schemaName, tables: ts })),
    fetchedAt: new Date().toISOString(),
    ...over,
  };
}

describe("connection index", () => {
  const orders = table("public", "orders", { foreignKeys: [fk(["customer_id"], "public", "customers", ["id"])] });
  const invoices = table("public", "invoices", { foreignKeys: [fk(["customer_id"], "public", "customers", ["id"])] });
  const customers = table("public", "customers");
  const employees = table("public", "employees", { foreignKeys: [fk(["manager_id"], "public", "employees", ["id"])] });
  const conn = connection("shop", [orders, invoices, customers, employees]);

  it("finds a table by schema and name", () => {
    expect(findTableIn(conn, "public", "orders")).toEqual(orders);
    expect(findTableIn(conn, "public", "nope")).toBeUndefined();
    expect(findTableIn(conn, "other", "orders")).toBeUndefined();
  });

  it("reads no schema as the default schema of a connection with schemas", () => {
    expect(findTableIn(conn, null, "orders")).toEqual(orders);
    expect(findSchemaIn(conn, null)?.name).toBe("public");
  });

  it("finds a table of a public-only Postgres connection by public or by no schema", () => {
    const publicOrders = table("public", "orders");
    const publicOnly = connection("public_only", [publicOrders]);
    expect(findTableIn(publicOnly, "public", "orders")).toEqual(publicOrders);
    expect(findTableIn(publicOnly, null, "orders")).toEqual(publicOrders);
    expect(findTableIn(publicOnly, "other", "orders")).toBeUndefined();
  });

  it("finds a table of a connection without schemas only by no schema, never by its database name", () => {
    const flatOrders = table(null, "orders");
    const flat = connection("flat", [flatOrders], { engine: "mysql", database: "shop" });
    expect(findTableIn(flat, null, "orders")).toEqual(flatOrders);
    expect(findSchemaIn(flat, null)?.name).toBeNull();
    expect(findTableIn(flat, "shop", "orders")).toBeUndefined();
  });

  it("is memoized per ConnectionCatalog object", () => {
    expect(connectionIndex(conn)).toBe(connectionIndex(conn));
  });

  it("reports every table pointing at a given one", () => {
    const incoming = incomingFksFor(conn, "public", "customers");
    expect(incoming.map((i) => i.fromTable).sort()).toEqual(["invoices", "orders"]);
  });

  it("agrees with the browse UI's incomingForeignKeys scan", () => {
    const { name: schema, tables: schemaTables } = conn.schemas[0]!;
    for (const t of schemaTables) {
      const scanned = incomingForeignKeys(schema, t, schemaTables)
        .map((i) => `${i.fromTable}.${i.fk.columns.join(",")}`)
        .sort();
      const indexed = incomingFksFor(conn, schema, t.name)
        .map((i) => `${i.fromTable}.${i.fk.columns.join(",")}`)
        .sort();
      expect(indexed).toEqual(scanned);
    }
  });

  it("excludes a table's self-reference from its own incoming FKs", () => {
    expect(incomingFksFor(conn, "public", "employees")).toEqual([]);
  });
});

describe("catalog index", () => {
  function vfk(over: Partial<VirtualFk>): VirtualFk {
    return {
      id: "v1",
      fromConnection: "shop-id",
      fromSchema: "public",
      fromTable: "orders",
      toConnection: "crm-id",
      toSchema: "public",
      toTable: "accounts",
      pairs: [{ from: "customer_id", to: "id" }],
      constants: [],
      label: null,
      joinHint: null,
      ...over,
    };
  }

  const catalog: Catalog = {
    connections: [connection("shop", [table("public", "orders")]), connection("crm", [table("public", "accounts")])],
    virtualFks: [vfk({}), vfk({ id: "v2", fromConnection: "shop-id", toConnection: "shop-id" })],
  };

  it("resolves connections by name and id", () => {
    const index = catalogIndex(catalog);
    expect(index.byName.get("crm")?.connectionId).toBe("crm-id");
    expect(index.nameById.get("shop-id")).toBe("shop");
  });

  it("indexes each virtual FK under both of its connections", () => {
    const { vfksByConnection } = catalogIndex(catalog);
    expect(vfksByConnection.get("crm-id")?.map((v) => v.id)).toEqual(["v1"]);
    expect(vfksByConnection.get("shop-id")?.map((v) => v.id)).toEqual(["v1", "v2"]);
  });

  it("lists a self-referential virtual FK once, not twice", () => {
    const { vfksByConnection } = catalogIndex(catalog);
    const shop = vfksByConnection.get("shop-id") ?? [];
    expect(shop.filter((v) => v.id === "v2")).toHaveLength(1);
  });
});
