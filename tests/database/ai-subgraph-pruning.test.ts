import { describe, it, expect } from "vitest";
import type { Catalog, ConnectionCatalog, TableInfo } from "@/lib/types";
import { findRelevantTableSubgraph, scoreTable, tokenizeQuestion } from "@/lib/introspect/relevance";
import { buildSkeleton } from "@/app/api/ai/skeleton";
import { systemMessages } from "@/app/api/ai/prompts";

function makeTable(name: string, cols: string[] = ["id"], fks: { schema: string; table: string; col: string }[] = []): TableInfo {
  return {
    name,
    kind: "table",
    comment: null,
    rowEstimate: 100,
    columns: cols.map((c, i) => ({
      name: c,
      dataType: "text",
      udtName: "text",
      nullable: false,
      default: null,
      isGenerated: false,
      ordinal: i + 1,
      comment: null,
      enumValues: null,
      enumSchema: null,
      arrayElementEnumSchema: null,
      maxLength: null,
      numeric: null,
    })),
    primaryKey: ["id"],
    foreignKeys: fks.map((f) => ({
      constraintName: `fk_${name}_${f.table}`,
      columns: [f.col],
      referencedSchema: f.schema,
      referencedTable: f.table,
      referencedColumns: ["id"],
    })),
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
  };
}

const mockConnection: ConnectionCatalog = {
  connectionId: "conn-1",
  connectionName: "ecommerce_db",
  engine: "postgres",
  database: "ecommerce",
  fetchedAt: new Date().toISOString(),
  schemas: [
    {
      name: "public",
      tables: [
        makeTable(
          "orders",
          ["id", "customer_id", "total_amount", "status"],
          [{ schema: "public", table: "customers", col: "customer_id" }],
        ),
        makeTable(
          "order_items",
          ["id", "order_id", "product_id", "quantity"],
          [
            { schema: "public", table: "orders", col: "order_id" },
            { schema: "public", table: "products", col: "product_id" },
          ],
        ),
        makeTable(
          "payments",
          ["id", "order_id", "amount", "currency", "payment_method"],
          [{ schema: "public", table: "orders", col: "order_id" }],
        ),
        makeTable("customers", ["id", "email", "name"]),
        makeTable("products", ["id", "title", "price", "category_id"]),
        makeTable("audit_logs", ["id", "action", "created_at"]),
        makeTable("user_sessions", ["id", "token", "expires_at"]),
        makeTable("system_metrics", ["id", "cpu_load", "memory_usage"]),
        makeTable("notifications", ["id", "message", "is_read"]),
        makeTable("warehouse_stock", ["id", "sku", "bin_location"]),
      ],
    },
  ],
};

const mockCatalog: Catalog = {
  connections: [mockConnection],
  virtualFks: [],
};

describe("AI Subgraph Pruning & Relevance", () => {
  it("extracts meaningful tokens from question", () => {
    const tokens = tokenizeQuestion("Show total revenue from completed orders and payments by currency");
    expect(tokens).toContain("revenue");
    expect(tokens).toContain("completed");
    expect(tokens).toContain("order");
    expect(tokens).toContain("orders");
    expect(tokens).toContain("payments");
    expect(tokens).toContain("currency");
    expect(tokens).not.toContain("show");
    expect(tokens).not.toContain("from");
    expect(tokens).not.toContain("by");
  });

  it("scores matching tables and columns accurately", () => {
    const ordersTable = mockConnection.schemas[0]!.tables.find((t) => t.name === "orders")!;
    const auditLogsTable = mockConnection.schemas[0]!.tables.find((t) => t.name === "audit_logs")!;
    const tokens = ["orders", "currency", "revenue"];

    const orderScore = scoreTable({ ...ordersTable, schema: "public" }, mockConnection, tokens);
    const auditScore = scoreTable({ ...auditLogsTable, schema: "public" }, mockConnection, tokens);

    expect(orderScore.score).toBeGreaterThanOrEqual(100);
    expect(auditScore.score).toBe(0);
  });

  it("extracts seed tables and expands 1-hop FK subgraph", () => {
    const result = findRelevantTableSubgraph(mockCatalog, "Total payments and order items for customer", ["ecommerce_db"]);

    expect(result.isPruned).toBe(true);

    const subgraphNames = result.subgraphTables.map((t) => t.table.name);
    // Seed and 1-hop related tables must be included
    expect(subgraphNames).toContain("orders");
    expect(subgraphNames).toContain("payments");
    expect(subgraphNames).toContain("order_items");
    expect(subgraphNames).toContain("customers");

    // Unrelated tables must be filtered out into otherTables
    const otherNames = result.otherTables.map((t) => t.table.name);
    expect(otherNames).toContain("audit_logs");
    expect(otherNames).toContain("user_sessions");
    expect(otherNames).toContain("system_metrics");
  });

  it("buildSkeleton uses subgraph pruning when question is specific", () => {
    const skeleton = buildSkeleton({
      catalog: mockCatalog,
      scope: ["ecommerce_db"],
      question: "Count payments for orders",
    });

    expect(skeleton.complete).toBe(false);
    expect(skeleton.text).toContain('"orders"');
    expect(skeleton.text).toContain('"payments"');
    expect(skeleton.text).not.toContain("audit_logs");
    expect(skeleton.tableIndex).toMatch(/^\/\/ Tables in scope .*public\.audit_logs/);
    expect(skeleton.tableIndex).toContain("public.orders");
  });

  it("keeps the cached system message identical across questions when pruned", () => {
    const first = buildSkeleton({ catalog: mockCatalog, scope: ["ecommerce_db"], question: "Count payments for orders" });
    const second = buildSkeleton({ catalog: mockCatalog, scope: ["ecommerce_db"], question: "audit logs per day" });
    const args = { rules: "", finalToolName: "submit_plan", maxExplorationSteps: 8, today: "2026-11-21", followUp: false };
    const [firstCached] = systemMessages({ ...args, skeleton: first });
    const [secondCached] = systemMessages({ ...args, skeleton: second });

    expect(first.text).not.toBe(second.text);
    expect(firstCached?.content).toBe(secondCached?.content);
  });

  it("preserves prior turn tables when combined conversation context is passed", () => {
    const priorTurns = ["Show me total payments by status", "Here are the payments..."];
    const followUp = "now include customer name";
    const combined = [...priorTurns, followUp].join(" ");

    const skeleton = buildSkeleton({
      catalog: mockCatalog,
      scope: ["ecommerce_db"],
      question: combined,
    });

    expect(skeleton.text).toContain('"payments"');
    expect(skeleton.text).toContain('"customers"');
    expect(skeleton.text).toContain('"orders"');
  });
});
