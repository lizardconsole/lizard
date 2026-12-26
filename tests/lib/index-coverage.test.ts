import { describe, it, expect } from "vitest";
import type { IndexInfo, IndexSuggestion, SchemaTable } from "@/lib/types";
import {
  buildIndexScript,
  createIndexSql,
  dropInvalidIndexSql,
  existingCoveringIndex,
  foldRedundantCandidates,
  indexName,
} from "@/lib/ai/index-coverage";

function index(name: string, columns: string[], extra: Partial<IndexInfo> = {}): IndexInfo {
  return { name, columns, unique: false, primary: false, method: "btree", partial: false, ...extra };
}

function table(indexes: IndexInfo[], primaryKey: string[] = ["id"]): SchemaTable {
  return {
    schema: "public",
    name: "orders",
    kind: "table",
    comment: null,
    rowEstimate: 1000,
    columns: [],
    primaryKey,
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes,
  };
}

describe("existingCoveringIndex", () => {
  it("treats an index whose leading columns match as covering", () => {
    const t = table([index("orders_status_created", ["status", "created_at"])]);
    expect(existingCoveringIndex(t, ["status"])).toBe("orders_status_created");
    expect(existingCoveringIndex(t, ["status", "created_at"])).toBe("orders_status_created");
  });

  it("does not treat a non-leading column or a longer suggestion as covered", () => {
    const t = table([index("orders_status_created", ["status", "created_at"])]);
    expect(existingCoveringIndex(t, ["created_at"])).toBeNull();
    expect(existingCoveringIndex(t, ["status", "created_at", "customer_id"])).toBeNull();
  });

  it("ignores invalid indexes left behind by a failed or cancelled concurrent build", () => {
    const t = table([index("idx_orders_customer_id", ["customer_id"], { invalid: true })]);
    expect(existingCoveringIndex(t, ["customer_id"])).toBeNull();
  });

  it("ignores partial indexes", () => {
    const t = table([index("orders_open_status", ["status"], { partial: true })]);
    expect(existingCoveringIndex(t, ["status"])).toBeNull();
  });

  it("only counts b-tree indexes as covering", () => {
    const t = table([
      index("orders_created_brin", ["created_at"], { method: "brin" }),
      index("orders_tags_gin", ["tags"], { method: "gin" }),
    ]);
    expect(existingCoveringIndex(t, ["created_at"])).toBeNull();
    expect(existingCoveringIndex(t, ["tags"])).toBeNull();
    expect(existingCoveringIndex(table([index("orders_status", ["status"], { method: "BTREE" })]), ["status"])).toBe("orders_status");
  });

  it("counts the primary key even when no primary index is listed", () => {
    expect(existingCoveringIndex(table([]), ["id"])).toBe("PRIMARY KEY");
  });
});

interface TaggedCandidate {
  table: SchemaTable;
  columns: string[];
  refs: string[];
}

function combineRefs(into: TaggedCandidate, from: TaggedCandidate): TaggedCandidate {
  return { ...into, refs: [...into.refs, ...from.refs] };
}

describe("foldRedundantCandidates", () => {
  it("folds prefixes and duplicates into the widest candidate, keeping their references", () => {
    const t = table([]);
    const result = foldRedundantCandidates<TaggedCandidate>(
      [
        { table: t, columns: ["status"], refs: ["q1"] },
        { table: t, columns: ["status", "created_at"], refs: ["q2"] },
        { table: t, columns: ["status", "created_at"], refs: ["q3"] },
        { table: t, columns: ["customer_id"], refs: ["q4"] },
      ],
      combineRefs,
    );
    expect(result.map((c) => [c.columns, c.refs.toSorted()])).toEqual([
      [
        ["status", "created_at"],
        ["q1", "q2", "q3"],
      ],
      [["customer_id"], ["q4"]],
    ]);
  });

  it("keeps candidates on different tables apart even when columns match", () => {
    const orders = table([]);
    const invoices = { ...table([]), name: "invoices" };
    const result = foldRedundantCandidates<TaggedCandidate>(
      [
        { table: orders, columns: ["status"], refs: ["q1"] },
        { table: invoices, columns: ["status", "due_at"], refs: ["q2"] },
      ],
      combineRefs,
    );
    expect(result).toHaveLength(2);
  });
});

describe("dropInvalidIndexSql", () => {
  it("drops a schema-qualified index, concurrently when requested", () => {
    expect(dropInvalidIndexSql("public", "idx_orders_customer_id", { concurrent: true })).toBe(
      'DROP INDEX CONCURRENTLY IF EXISTS "public"."idx_orders_customer_id";',
    );
    expect(dropInvalidIndexSql("public", "idx_orders_customer_id", { concurrent: false })).toBe(
      'DROP INDEX IF EXISTS "public"."idx_orders_customer_id";',
    );
  });
});

describe("createIndexSql", () => {
  it("builds a concurrent, idempotent postgres statement", () => {
    const name = indexName("postgres", "orders", ["status", "created_at"]);
    expect(name).toBe("idx_orders_status_created_at");
    expect(createIndexSql("postgres", "public", "orders", ["status", "created_at"], name)).toBe(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_orders_status_created_at" ON "public"."orders" ("status", "created_at");',
    );
  });

  it("targets public for a postgres table listed without a schema", () => {
    expect(createIndexSql("postgres", null, "orders", ["status"], "idx_orders_status")).toBe(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_orders_status" ON "public"."orders" ("status");',
    );
    expect(dropInvalidIndexSql(null, "idx_orders_status", { concurrent: false })).toBe(
      'DROP INDEX IF EXISTS "public"."idx_orders_status";',
    );
  });

  it("builds a mysql statement with backtick quoting", () => {
    expect(createIndexSql("mysql", "shop", "orders", ["status"], "idx_orders_status")).toBe(
      "CREATE INDEX `idx_orders_status` ON `shop`.`orders` (`status`);",
    );
  });

  it("keeps index names within the engine limit", () => {
    const long = indexName("postgres", "a".repeat(50), ["b".repeat(30)]);
    expect(long.length).toBeLessThanOrEqual(63);
  });

  it("gives different column sets on a long table name different truncated names", () => {
    const table = "customer_subscription_billing_events_archive";
    const first = indexName("postgres", table, ["account_identifier", "created_at"]);
    const second = indexName("postgres", table, ["account_identifier", "status"]);
    expect(first.length).toBeLessThanOrEqual(63);
    expect(second.length).toBeLessThanOrEqual(63);
    expect(first).not.toBe(second);
    expect(indexName("postgres", table, ["account_identifier", "created_at"])).toBe(first);
  });
});

describe("buildIndexScript", () => {
  const suggestions: IndexSuggestion[] = [
    {
      schema: "public",
      table: "orders",
      columns: ["status", "created_at"],
      name: "idx_orders_status_created_at",
      sql: "",
      impact: "high",
      reason: "filters on status,\n sorts by created_at",
      panels: [{ id: "p1", title: "Revenue" }],
    },
    {
      schema: "public",
      table: "events",
      columns: ["user_id"],
      name: "idx_events_user_id",
      sql: "",
      impact: "low",
      reason: "",
      panels: [],
    },
  ];

  it("puts every statement on its own line with a one-line comment above it", () => {
    const script = buildIndexScript(suggestions, { connection: "analytics", engine: "postgres", concurrent: true });
    const lines = script.trim().split("\n");
    expect(lines[0]).toBe('-- 2 suggested indexes for "analytics" (PostgreSQL)');
    expect(script).toContain(
      '-- high · Revenue · filters on status, sorts by created_at\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_orders_status_created_at"',
    );
    expect(script).toContain('-- low\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_events_user_id"');
    expect(lines.filter((l) => l.startsWith("CREATE INDEX"))).toHaveLength(2);
    expect(lines.filter((l) => !l.startsWith("--") && !l.startsWith("CREATE INDEX") && l !== "")).toEqual([]);
  });

  it("drops CONCURRENTLY for a single-script postgres run", () => {
    const script = buildIndexScript(suggestions, { connection: "analytics", engine: "postgres", concurrent: false });
    expect(script).not.toContain("CONCURRENTLY IF");
    expect(script).toContain('CREATE INDEX IF NOT EXISTS "idx_events_user_id"');
  });
});
