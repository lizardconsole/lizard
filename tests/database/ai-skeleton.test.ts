import { describe, it, expect } from "vitest";
import { buildSkeleton } from "@/app/api/ai/skeleton";
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo } from "@/lib/types";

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
    primaryKey: [],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
    ...over,
  };
}

function catalogOf(tables: TableInfo[], over: Partial<ConnectionCatalog> = {}): Catalog {
  return {
    connections: [
      {
        connectionId: "shop-id",
        connectionName: "shop",
        engine: "postgres",
        database: "shop",
        schemas: [{ name: "public", tables }],
        fetchedAt: new Date().toISOString(),
        ...over,
      },
    ],
    virtualFks: [],
  };
}

const orders = table(
  "orders",
  [
    column("id", { udtName: "int8", nullable: false }),
    column("customer_id", { udtName: "int8" }),
    column("status", { enumValues: ["paid", "refunded"] }),
  ],
  {
    primaryKey: ["id"],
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

describe("AI schema skeleton tiers", () => {
  it("renders DBML when the scope fits the budget", () => {
    const { detail, text } = buildSkeleton(catalogOf([orders]));
    expect(detail).toBe("dbml");
    // Types, keys, fk targets and enum values are all what lets the model skip
    // a describe_table round-trip.
    expect(text).toContain('Table "orders"');
    expect(text).toContain("int8");
    expect(text).toContain("enum: paid | refunded");
    expect(text).toContain("customers");
  });

  it("falls back to the compact column format when DBML is too large", () => {
    const budget = buildSkeleton(catalogOf([orders])).text.length - 1;
    const { detail, text } = buildSkeleton(catalogOf([orders]), undefined, budget);
    expect(detail).toBe("columns");
    expect(text).toContain("id int8 pk");
    expect(text).toContain("fk→public.customers.id");
  });

  it("falls back to bare column names when even the compact format is too large", () => {
    const compact = buildSkeleton(catalogOf([orders]), undefined, buildSkeleton(catalogOf([orders])).text.length - 1);
    const { detail, text } = buildSkeleton(catalogOf([orders]), undefined, compact.text.length - 1);
    expect(detail).toBe("names");
    expect(text).toContain("id, customer_id, status");
    expect(text).not.toContain("enum:paid|refunded");
  });

  it("falls back to table names only when even column names are too large", () => {
    // Room for the connection line plus the bare table line, but not for the
    // column names that would follow it.
    const { detail, text, truncated } = buildSkeleton(catalogOf([orders]), undefined, 80);
    expect(detail).toBe("tables");
    expect(truncated).toBe(false);
    expect(text).toContain("public.orders (~100 rows)");
    expect(text).not.toContain("customer_id");
  });

  it("truncates rather than emitting a listing no context window could hold", () => {
    // The microservice-per-database shape: far more tables than any tier can
    // fit, where silently shipping the whole listing would blow the context
    // window and silently cutting it would make the model treat unseen tables
    // as nonexistent.
    const many = Array.from({ length: 20_000 }, (_, i) => table(`t${i}`, [column("id")]));
    const { detail, text, truncated } = buildSkeleton(catalogOf(many), undefined, 2_000);
    expect(detail).toBe("tables");
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThan(2_500);
    expect(text).toContain("listing truncated");
  });

  it("reports a complete listing as not truncated", () => {
    const { truncated } = buildSkeleton(catalogOf([orders]));
    expect(truncated).toBe(false);
  });

  it("names every table when the floor tier fits", () => {
    // Wide enough that both column tiers overflow, few enough that the bare
    // table listing still fits — so nothing is truncated.
    const many = Array.from({ length: 50 }, (_, i) =>
      table(
        `t${i}`,
        Array.from({ length: 12 }, (_, c) => column(`some_column_named_${c}`)),
      ),
    );
    const { detail, text, truncated } = buildSkeleton(catalogOf(many), undefined, 2_000);
    expect(detail).toBe("tables");
    expect(truncated).toBe(false);
    for (let i = 0; i < 50; i++) expect(text).toContain(`public.t${i} `);
  });

  it("skips connections outside the scope and ones that failed to introspect", () => {
    const broken = catalogOf([orders], { error: "connection refused" });
    expect(buildSkeleton(broken).text).toBe("");
    expect(buildSkeleton(catalogOf([orders]), ["other"]).text).toBe("");
    expect(buildSkeleton(catalogOf([orders]), ["shop"]).text).toContain('Table "orders"');
  });

  it("stops rendering once over budget instead of building the whole catalog", () => {
    // A thousand microservice databases' worth of tables, far past a small
    // budget. The guard is that the output stays bounded by the budget rather
    // than by the catalog — no tier materialises the full text first.
    const many = Array.from({ length: 30_000 }, (_, i) =>
      table(`t${i}`, [column("id"), column("name"), column("created_at")]),
    );
    const { detail, text } = buildSkeleton(catalogOf(many), undefined, 2_000);
    expect(detail).toBe("tables");
    expect(text.length).toBeLessThan(2_500);
  });
});
