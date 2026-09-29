import { describe, it, expect, beforeAll } from "vitest";
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo, VirtualFk } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("search-test");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { searchTableOrColumn } = await import("@/app/api/ai/tools/search-table-or-column");
const store = await import("@/lib/metadata/store");

function column(name: string, over: Partial<ColumnInfo> = {}): ColumnInfo {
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
    ...over,
  };
}

function table(name: string, columns: ColumnInfo[], over: Partial<TableInfo> = {}): TableInfo {
  return {
    schema: "public",
    name,
    kind: "table",
    comment: null,
    rowEstimate: 100,
    columns,
    primaryKey: ["id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
    ...over,
  };
}

function connection(name: string, tables: TableInfo[]): ConnectionCatalog {
  return {
    connectionId: name,
    connectionName: name,
    engine: "postgres",
    database: `${name}_db`,
    schemas: [{ name: "public", tables }],
    fetchedAt: new Date().toISOString(),
  };
}

beforeAll(async () => {
  await store.initMetadataDb();
});

const customers = table("customers", [
  column("id", { udtName: "int8", nullable: false }),
  column("email", { udtName: "citext", nullable: false }),
]);

const orders = table(
  "orders",
  [
    column("id", { udtName: "int8", nullable: false }),
    column("customer_id", { udtName: "int8", nullable: false }),
    column("revenue", { udtName: "numeric" }),
  ],
  {
    foreignKeys: [
      {
        constraintName: "orders_customer_fk",
        columns: ["customer_id"],
        referencedSchema: "public",
        referencedTable: "customers",
        referencedColumns: ["id"],
      },
    ],
  },
);

const revenueReports = table("revenue_reports", [
  column("id", { udtName: "int8", nullable: false }),
  column("total_revenue", { udtName: "numeric" }),
]);

const products = table("products", [
  column("id", { udtName: "int8", nullable: false }),
  column("sku", { udtName: "text", nullable: false }),
]);

const warehouseStock = table("warehouse_stock", [
  column("id", { udtName: "int8", nullable: false }),
  column("product_sku", { udtName: "text", nullable: false }),
  column("quantity", { udtName: "int4" }),
]);

const skuVfk: VirtualFk = {
  id: "vfk-sku",
  fromConnection: "mydb",
  fromSchema: "public",
  fromTable: "warehouse_stock",
  toConnection: "mydb",
  toSchema: "public",
  toTable: "products",
  pairs: [{ from: "product_sku", to: "sku" }],
  constants: [],
  joinHint: null,
  label: null,
};

const compositeVfk: VirtualFk = {
  ...skuVfk,
  id: "vfk-composite",
  pairs: [
    { from: "product_sku", to: "sku" },
    { from: "product_sku", to: "sku" },
  ],
};

const externalOrders = table("orders", [
  column("id", { udtName: "int8", nullable: false }),
  column("customer_id", { udtName: "int8", nullable: false }),
]);

const crossConnVfk: VirtualFk = {
  id: "vfk-cross-conn",
  fromConnection: "orders_service",
  fromSchema: "public",
  fromTable: "orders",
  toConnection: "mydb",
  toSchema: "public",
  toTable: "customers",
  pairs: [{ from: "customer_id", to: "id" }],
  constants: [],
  joinHint: null,
  label: null,
};

const catalog: Catalog = {
  connections: [connection("mydb", [customers, orders, revenueReports, products, warehouseStock])],
  virtualFks: [skuVfk],
};

describe("searchTableOrColumn", () => {
  it("returns no matches untouched", async () => {
    expect(await searchTableOrColumn(catalog, ["zzz_nonexistent"])).toEqual({ format: "csv", text: "no matches" });
  });

  it("returns full DBML for a small match set, with score in the table Note", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["revenue"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "orders"');
    expect(text).toContain('"customer_id" int8 [not null]');
    expect(text).toMatch(/Note: '[^']*search match [\d.]+ — matched via column "revenue"/);
  });

  it("gives a table-name-only match its full column list, not an empty one", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["revenue_reports"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "revenue_reports"');
    expect(text).toContain('"total_revenue" numeric');
    expect(text).toMatch(/Note: '[^']*search match [\d.]+ — matched by table name/);
  });

  it("pulls in a one-hop FK neighbor as a real Ref, not a dangling fk note", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["revenue"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "customers"');
    expect(text).toContain(RELATION_CONTEXT_NOTE_FRAGMENT);
    expect(text).toMatch(/Ref "orders_customer_fk":"customers"."id" < "orders"."customer_id"/);
    expect(text).not.toContain("fk → public.customers.id");
  });

  it("falls back to the scored CSV format once the DBML estimate is over budget", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["revenue"], undefined, 15, 10);
    expect(format).toBe("csv");
    expect(text.startsWith("table,score,columns")).toBe(true);
    expect(text).toContain("mydb.public.orders");
  });

  it("surfaces a table/column display-name override as a label, without renaming the real identifier", async () => {
    await store.setTableOverride({
      connectionId: "mydb",
      schema: "public",
      table: "orders",
      hidden: false,
      displayColumn: null,
      label: "Customer Orders",
      note: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
      tags: [],
    });
    await store.setColumnOverride({
      id: v7(),
      connectionId: "mydb",
      schema: "public",
      table: "orders",
      column: "revenue",
      label: "Revenue (USD)",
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
    });

    const { format, text } = await searchTableOrColumn(catalog, ["revenue"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "orders"');
    expect(text).toMatch(/Note: '[^']*label: "Customer Orders"/);
    expect(text).toMatch(/"revenue" numeric \[note: 'label: "Revenue \(USD\)"'\]/);
  });

  it("finds a table by a tag alone, with no name/comment/column overlap", async () => {
    await store.setTableOverride({
      connectionId: "mydb",
      schema: "public",
      table: "revenue_reports",
      hidden: false,
      displayColumn: null,
      label: null,
      note: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
      tags: ["finance-critical"],
    });

    const { format, text } = await searchTableOrColumn(catalog, ["finance-critical"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "revenue_reports"');
  });

  it("keeps both sides as real search matches and still emits the real Ref between them", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["orders", "customers"]);
    expect(format).toBe("dbml");
    expect(text).toMatch(/Table "orders"[\s\S]*Note: '[^']*search match/);
    expect(text).toMatch(/Table "customers"[\s\S]*Note: '[^']*search match/);
    expect(text).not.toContain(RELATION_CONTEXT_NOTE_FRAGMENT);
    expect(text).toMatch(/Ref "orders_customer_fk":"customers"."id" < "orders"."customer_id"/);
  });

  it("finds a virtual FK between two independently-matched tables and emits a real bare Ref", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["warehouse_stock", "products"]);
    expect(format).toBe("dbml");
    expect(text).toMatch(/^Ref: "public"\."warehouse_stock"\."product_sku" > "public"\."products"\."sku"$/m);
    expect(text).not.toContain("// VIRTUAL RELATIONSHIP");
    expect(text).toMatch(/"product_sku" text \[not null, note: '[^']*VIRTUAL RELATIONSHIP[^']*join to mydb\.public\.products\.sku'\]/);
    expect(text).toMatch(
      /"sku" text \[not null, note: '[^']*VIRTUAL RELATIONSHIP[^']*join to mydb\.public\.warehouse_stock\.product_sku'\]/,
    );
  });

  it("pulls in a virtual-FK neighbor even though it never matched the search itself", async () => {
    const { format, text } = await searchTableOrColumn(catalog, ["warehouse_stock"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "products"');
    expect(text).toContain(RELATION_CONTEXT_NOTE_FRAGMENT);
    expect(text).toMatch(/Ref: "public"\."warehouse_stock"\."product_sku" > "public"\."products"\."sku"/);
  });

  it("falls back to a comment block for a multi-pair virtual FK instead of a fabricated Ref", async () => {
    const withComposite: Catalog = { ...catalog, virtualFks: [compositeVfk] };
    const { format, text } = await searchTableOrColumn(withComposite, ["warehouse_stock"]);
    expect(format).toBe("dbml");
    expect(text).toContain("// VIRTUAL RELATIONSHIP");
    expect(text).not.toMatch(/^Ref: "public"\."warehouse_stock"/m);
  });

  it("finds an incoming virtual FK from a different, already-loaded connection", async () => {
    const withOrdersService: Catalog = {
      connections: [...catalog.connections, connection("orders_service", [externalOrders])],
      virtualFks: [crossConnVfk],
    };
    const { format, text } = await searchTableOrColumn(withOrdersService, ["customers"]);
    expect(format).toBe("dbml");
    expect(text).toContain('Table "orders"');
    expect(text).not.toMatch(/^Ref:/m);
    expect(text).toMatch(/"customer_id" int8 \[not null, note: '[^']*VIRTUAL RELATIONSHIP[^']*join to mydb\.public\.customers\.id'\]/);
    expect(text).toMatch(
      /"id" int8 \[pk, not null, note: '[^']*VIRTUAL RELATIONSHIP[^']*join to orders_service\.public\.orders\.customer_id'\]/,
    );
  });

  it("still names an incoming virtual FK from a connection that isn't loaded at all, instead of going silent", async () => {
    const withoutOrdersService: Catalog = { connections: catalog.connections, virtualFks: [crossConnVfk] };
    const { format, text } = await searchTableOrColumn(withoutOrdersService, ["customers"]);
    expect(format).toBe("dbml");
    expect(text).toContain("// VIRTUAL RELATIONSHIP");
    expect(text).toContain("orders_service");
  });

  it("resolves an unloaded connection's real name from the store, not its raw id", async () => {
    const registered = await store.addConnection({
      name: "events_service",
      engine: "postgres",
      database: "events_db",
      host: "localhost",
      port: 5432,
      readUser: "postgres",
      readPassword: "pw",
      writeUser: null,
      writePassword: null,
      ssl: false,
      readOnly: false,
      allowedSchemas: null,
      options: null,
    });
    const unloadedVfk: VirtualFk = {
      ...crossConnVfk,
      id: "vfk-unloaded-name",
      fromConnection: registered.id,
      pairs: [
        { from: "user.id", to: "id" },
        { from: "user.id", to: "id" },
      ],
    };
    const withUnloaded: Catalog = { connections: catalog.connections, virtualFks: [unloadedVfk] };
    const { text } = await searchTableOrColumn(withUnloaded, ["customers"]);
    expect(text).toContain("events_service.public.orders");
    expect(text).not.toContain(registered.id);
  });
});

const RELATION_CONTEXT_NOTE_FRAGMENT = "included for relation context — not a search match";
