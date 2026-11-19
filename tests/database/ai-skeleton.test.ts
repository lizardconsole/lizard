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

describe("AI schema skeleton", () => {
  it("renders the whole scope as DBML when it fits the budget", () => {
    const { complete, text } = buildSkeleton({ catalog: catalogOf([orders]) });
    expect(complete).toBe(true);
    expect(text).toContain('Table "orders"');
    expect(text).toContain("int8");
    expect(text).toContain("enum: paid | refunded");
    expect(text).toContain("customers");
  });

  it("stays DBML when the scope is too large, listing the tables it couldn't fit by name", () => {
    const wide = (name: string) =>
      table(
        name,
        Array.from({ length: 20 }, (_, c) => column(`some_column_named_${c}`)),
      );
    const many = Array.from({ length: 40 }, (_, i) => wide(`t${i}`));
    const { complete, text } = buildSkeleton({ catalog: catalogOf(many), budget: 4_000 });
    expect(complete).toBe(false);
    expect(text).toContain('Table "t0"');
    expect(text).toMatch(/\/\/ Tables not shown here: .*public\.t39/);
    expect(text).not.toMatch(/\bnn\b|fk→|enum:/);
  });

  it("never builds a schema no context window could hold", () => {
    const many = Array.from({ length: 30_000 }, (_, i) => table(`t${i}`, [column("id"), column("name"), column("created_at")]));
    const { complete, text } = buildSkeleton({ catalog: catalogOf(many), budget: 2_000 });
    expect(complete).toBe(false);
    expect(text.length).toBeLessThan(2_500);
    expect(text).toMatch(/… and \d+ more/);
  });

  it("skips connections outside the scope and ones that failed to introspect", () => {
    const broken = catalogOf([orders], { error: "connection refused" });
    expect(buildSkeleton({ catalog: broken }).text).toBe("");
    expect(buildSkeleton({ catalog: catalogOf([orders]), scope: ["other"] }).text).toBe("");
    expect(buildSkeleton({ catalog: catalogOf([orders]), scope: ["shop"] }).text).toContain('Table "orders"');
  });
});

describe("describe_table deduping against the skeleton", () => {
  const ref = { connection: "shop", schema: "public", table: "orders" };

  it("claims coverage only for tables the skeleton shows in full", () => {
    const catalog = catalogOf([orders]);
    expect(skeletonCovers({ skeleton: buildSkeleton({ catalog }), catalog })?.(ref)).toBe(true);

    const lean = buildSkeleton({ catalog, budget: 50 });
    expect(lean.complete).toBe(false);
    expect(skeletonCovers({ skeleton: lean, catalog })).toBeUndefined();
  });

  it("does not claim coverage for a table the skeleton never rendered", () => {
    const catalog = catalogOf([orders]);
    const covers = skeletonCovers({ skeleton: buildSkeleton({ catalog }), catalog });
    expect(covers?.({ ...ref, table: "ghost" })).toBe(false);
  });

  it("returns a pointer instead of DBML the skeleton already carries", async () => {
    const catalog = catalogOf([orders]);
    const covers = skeletonCovers({ skeleton: buildSkeleton({ catalog }), catalog });
    const out = String(await runDescribe(catalog, covers, [ref]));
    expect(out).toContain("already shown in full");
    expect(out).not.toContain('Table "orders"');
  });

  it("supports object parameters for buildSkeleton and skeletonCovers", () => {
    const catalog = catalogOf([orders]);
    const skeleton = buildSkeleton({ catalog, scope: ["shop"], question: "orders" });
    expect(skeleton.text).toContain('Table "orders"');
    expect(skeletonCovers({ skeleton, catalog })?.(ref)).toBe(true);
    expect(skeletonCovers({ skeleton })?.(ref)).toBe(true);
  });
});
