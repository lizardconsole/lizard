import { describe, it, expect } from "vitest";
import { buildSkeleton, skeletonCovers } from "@/app/api/ai/skeleton";
import { createDescribeTableTool, type OverviewCovers, type TableRef } from "@/app/api/ai/tools/describe-table";
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo } from "@/lib/types";

function runDescribe(catalog: Catalog, covers: OverviewCovers | undefined, tables: TableRef[]) {
  const describeTool = createDescribeTableTool(catalog, covers) as unknown as {
    execute: (input: { tables: TableRef[] }, options: Record<string, unknown>) => Promise<unknown>;
  };
  return describeTool.execute({ tables }, {});
}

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
    const { detail, text, truncated } = buildSkeleton(catalogOf([orders]), undefined, 80);
    expect(detail).toBe("tables");
    expect(truncated).toBe(false);
    expect(text).toContain("public.orders (~100 rows)");
    expect(text).not.toContain("customer_id");
  });

  it("truncates rather than emitting a listing no context window could hold", () => {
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
    const many = Array.from({ length: 30_000 }, (_, i) =>
      table(`t${i}`, [column("id"), column("name"), column("created_at")]),
    );
    const { detail, text } = buildSkeleton(catalogOf(many), undefined, 2_000);
    expect(detail).toBe("tables");
    expect(text.length).toBeLessThan(2_500);
  });
});

describe("describe_table deduping against the skeleton", () => {
  const ref = { connection: "shop", schema: "public", table: "orders" };

  it("claims coverage only when the skeleton carries complete DBML", () => {
    const catalog = catalogOf([orders]);
    expect(skeletonCovers(buildSkeleton(catalog), catalog)?.(ref)).toBe(true);

    const lean = buildSkeleton(catalog, undefined, 200);
    expect(lean.detail).not.toBe("dbml");
    expect(skeletonCovers(lean, catalog)).toBeUndefined();
  });

  it("does not claim coverage for a table the skeleton never rendered", () => {
    const catalog = catalogOf([orders]);
    const covers = skeletonCovers(buildSkeleton(catalog), catalog);
    expect(covers?.({ ...ref, table: "ghost" })).toBe(false);
  });

  it("returns a pointer instead of DBML the skeleton already carries", async () => {
    const catalog = catalogOf([orders]);
    const covers = skeletonCovers(buildSkeleton(catalog), catalog);
    const out = String(await runDescribe(catalog, covers, [ref]));
    expect(out).toContain("already shown in full");
    expect(out).not.toContain('Table "orders"');
  });

  it("still returns full DBML when the skeleton does not carry it", async () => {
    const catalog = catalogOf([orders]);
    const out = String(await runDescribe(catalog, undefined, [ref]));
    expect(out).toContain('Table "orders"');
    expect(out).not.toContain("already shown in full");
  });
});
