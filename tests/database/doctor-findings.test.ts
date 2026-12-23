import { describe, it, expect } from "vitest";
import { DoctorFindings } from "@/lib/ai/doctor-findings";
import { TableIndex, batchTables, compactTable, unlabelledTables, unresolvedForeignKeyColumns } from "@/lib/ai/doctor-batches";
import { estimateDbmlChars } from "@/lib/introspect/dbml";
import type { ColumnInfo, SchemaTable, TableOverride, VirtualFk } from "@/lib/types";

function column(name: string, udtName = "int8"): ColumnInfo {
  return {
    name,
    dataType: udtName,
    udtName,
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
  };
}

function table(schema: string, name: string, columns: string[], over: Partial<SchemaTable> = {}): SchemaTable {
  return {
    schema,
    name,
    kind: "table",
    comment: null,
    rowEstimate: 0,
    columns: columns.map((c) => column(c)),
    primaryKey: ["id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
    ...over,
  };
}

const orders = table("public", "orders", ["id", "user_id", "cust_id", "created_at"]);
const users = table("public", "users", ["id", "email"]);

function findings(overrides: TableOverride[] = [], virtualFks: VirtualFk[] = []) {
  return new DoctorFindings(new TableIndex([orders, users]), {
    connectionId: "c1",
    overrides,
    virtualFks,
    maxTagsPerTable: 3,
  });
}

function override(over: Partial<TableOverride>): TableOverride {
  return {
    connectionId: "c1",
    schema: "public",
    table: "orders",
    hidden: false,
    displayColumn: null,
    label: null,
    note: null,
    primaryKey: null,
    searchable: false,
    defaultSort: null,
    defaultSortDir: null,
    tags: [],
    ...over,
  };
}

describe("DoctorFindings.acceptTables", () => {
  it("keeps a label for a table that exists and normalizes its tags", () => {
    const accepted = findings().acceptTables([
      { schema: "public", table: "orders", label: "  Orders ", tags: ["Billing", "billing", "", "a", "b"], note: "x" },
    ]);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.label).toBe("Orders");
    expect(accepted[0]!.tags).toEqual(["billing", "a", "b"]);
  });

  it("drops unknown tables, empty labels and duplicates", () => {
    const filter = findings();
    expect(filter.acceptTables([{ schema: "public", table: "ghost", label: "Ghost", tags: [], note: "" }])).toEqual([]);
    expect(filter.acceptTables([{ schema: "public", table: "orders", label: "   ", tags: [], note: "" }])).toEqual([]);
    expect(filter.acceptTables([{ schema: "public", table: "orders", label: "Orders", tags: [], note: "" }])).toHaveLength(1);
    expect(filter.acceptTables([{ schema: "public", table: "orders", label: "Orders", tags: [], note: "" }])).toEqual([]);
  });

  it("drops a proposal that matches the override already stored", () => {
    const stored = [override({ label: "Orders", tags: ["billing"] })];
    expect(findings(stored).acceptTables([{ schema: "public", table: "orders", label: "Orders", tags: ["Billing"], note: "" }])).toEqual(
      [],
    );
  });

  it("keeps a proposal that adds a tag to an existing label", () => {
    const stored = [override({ label: "Orders", tags: ["billing"] })];
    const accepted = findings(stored).acceptTables([
      { schema: "public", table: "orders", label: "Orders", tags: ["billing", "revenue"], note: "" },
    ]);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.tags).toEqual(["billing", "revenue"]);
  });
});

describe("DoctorFindings.acceptRelationships", () => {
  const proposal = {
    fromSchema: "public",
    fromTable: "orders",
    toSchema: "public",
    toTable: "users",
    pairs: [{ from: "user_id", to: "id" }],
    label: null,
    joinHint: null,
    note: "orders.user_id names users",
  };

  it("keeps a well-formed relationship once", () => {
    const filter = findings();
    expect(filter.acceptRelationships([proposal])).toHaveLength(1);
    expect(filter.acceptRelationships([proposal])).toEqual([]);
  });

  it("rejects a pair naming a column that does not exist", () => {
    expect(findings().acceptRelationships([{ ...proposal, pairs: [{ from: "nope", to: "id" }] }])).toEqual([]);
    expect(findings().acceptRelationships([{ ...proposal, pairs: [{ from: "user_id", to: "nope" }] }])).toEqual([]);
  });

  it("flags proposals naming unknown tables or columns as unresolved", () => {
    const filter = findings();
    expect(filter.unresolved(proposal)).toBe(false);
    expect(filter.unresolved({ ...proposal, toTable: "ghosts" })).toBe(true);
    expect(filter.unresolved({ ...proposal, pairs: [{ from: "userId", to: "id" }] })).toBe(true);
  });

  it("rejects a relationship the database already declares as a foreign key", () => {
    const declared = table("public", "orders", ["id", "user_id"], {
      foreignKeys: [
        {
          constraintName: "orders_user_fk",
          columns: ["user_id"],
          referencedSchema: "public",
          referencedTable: "users",
          referencedColumns: ["id"],
        },
      ],
    });
    const filter = new DoctorFindings(new TableIndex([declared, users]), {
      connectionId: "c1",
      overrides: [],
      virtualFks: [],
      maxTagsPerTable: 3,
    });
    expect(filter.acceptRelationships([proposal])).toEqual([]);
  });

  it("rejects a relationship an existing virtual FK already covers", () => {
    const existing: VirtualFk = {
      id: "v1",
      fromConnection: "c1",
      fromSchema: "public",
      fromTable: "orders",
      toConnection: "c1",
      toSchema: "public",
      toTable: "users",
      pairs: [{ from: "user_id", to: "id" }],
      constants: [],
      label: null,
      joinHint: null,
    };
    expect(findings([], [existing]).acceptRelationships([proposal])).toEqual([]);
  });
});

describe("doctor batching", () => {
  it("covers every table exactly once", () => {
    const tables = Array.from({ length: 7 }, (_, i) => table("public", `t${i}`, ["id"]));
    const batches = batchTables(tables, 3);
    expect(batches.map((b) => b.tables.length)).toEqual([3, 3, 1]);
    expect(batches.flatMap((b) => b.tables.map((t) => t.name))).toEqual(tables.map((t) => t.name));
  });

  it("starts a new batch once the next table would overflow the character budget", () => {
    const wide = (name: string) =>
      table(
        "public",
        name,
        Array.from({ length: 40 }, (_, i) => `col_${i}`),
      );
    const tables = [wide("a"), wide("b"), wide("c"), table("public", "d", ["id"])];
    const budget = estimateDbmlChars([tables[0]!]) + estimateDbmlChars([tables[3]!]);
    const batches = batchTables(tables, 25, budget);
    expect(batches.map((b) => b.tables.map((t) => t.name))).toEqual([["a"], ["b"], ["c", "d"]]);
  });

  it("still sends a table larger than the budget, on its own", () => {
    const huge = table(
      "public",
      "huge",
      Array.from({ length: 200 }, (_, i) => `col_${i}`),
    );
    expect(batchTables([huge, users], 25, 10).map((b) => b.tables.map((t) => t.name))).toEqual([["huge"], ["users"]]);
  });

  it("treats undeclared id-suffixed columns as reference candidates", () => {
    expect(unresolvedForeignKeyColumns(orders)).toEqual(["user_id", "cust_id"]);
  });

  it("treats camelCase id columns as reference candidates", () => {
    const camel = table("public", "orders", ["id", "userId", "customerID", "ID"]);
    expect(unresolvedForeignKeyColumns(camel)).toEqual(["userId", "customerID"]);
  });

  it("treats a lowercase column glued onto id as a reference when that table exists", () => {
    const legacy = table("public", "orders", ["id", "userid", "orgid", "paid"]);
    expect(unresolvedForeignKeyColumns(legacy, new Set(["users", "org"]))).toEqual(["userid", "orgid"]);
    expect(unresolvedForeignKeyColumns(legacy)).toEqual([]);
  });

  it("does not mistake words ending in -id for references", () => {
    const words = table("public", "orders", ["id", "paid", "valid", "android", "uuid"]);
    expect(unresolvedForeignKeyColumns(words)).toEqual([]);
  });

  it("ignores a bare id and a column a real foreign key already claims", () => {
    const claimed = table("public", "orders", ["id", "user_id", "team_id"], {
      foreignKeys: [
        {
          constraintName: "orders_team_fk",
          columns: ["team_id"],
          referencedSchema: "public",
          referencedTable: "teams",
          referencedColumns: ["id"],
        },
      ],
    });
    expect(unresolvedForeignKeyColumns(claimed)).toEqual(["user_id"]);
  });
});

describe("unlabelledTables", () => {
  it("skips tables that already carry a label, whoever set it", () => {
    const stored = [override({ table: "orders", label: "Orders" })];
    expect(unlabelledTables([orders, users], stored, "c1").map((t) => t.name)).toEqual(["users"]);
  });

  it("keeps a table whose override exists but has no label", () => {
    const stored = [override({ table: "orders", label: null, tags: ["billing"] })];
    expect(unlabelledTables([orders, users], stored, "c1").map((t) => t.name)).toEqual(["orders", "users"]);
  });

  it("honours a pattern override that labels a whole schema", () => {
    const stored = [override({ schema: "public", table: "*", label: "Everything" })];
    expect(unlabelledTables([orders, users], stored, "c1")).toEqual([]);
  });

  it("ignores an override belonging to another connection", () => {
    const stored = [override({ table: "orders", label: "Orders", connectionId: "other" })];
    expect(unlabelledTables([orders, users], stored, "c1").map((t) => t.name)).toEqual(["orders", "users"]);
  });
});

describe("TableIndex.relationshipScope", () => {
  const invoices = table("public", "invoices", ["id", "total"]);
  const all = [orders, users, invoices];

  it("sends the whole connection when its schema fits the budget", () => {
    const scope = new TableIndex(all).relationshipScope([orders], { charBudget: 1_000_000, perColumn: 5 });
    expect(scope.map((t) => t.name).sort()).toEqual(["invoices", "orders", "users"]);
  });

  it("narrows to the batch plus fuzzy-matched targets once over budget", () => {
    const scope = new TableIndex(all).relationshipScope([orders], { charBudget: 1, perColumn: 5 });
    const names = scope.map((t) => t.name).sort();
    expect(names).toContain("orders");
    expect(names).toContain("users");
    expect(names).not.toContain("invoices");
  });

  it("matches a glued lowercase id column to its target table", () => {
    const legacyOrders = table("public", "orders", ["id", "invoiceid"]);
    const scope = new TableIndex([legacyOrders, users, invoices]).relationshipScope([legacyOrders], { charBudget: 1, perColumn: 5 });
    expect(scope.map((t) => t.name)).toContain("invoices");
  });

  it("matches a camelCase column to its target table", () => {
    const camelOrders = table("public", "orders", ["id", "invoiceId"]);
    const scope = new TableIndex([camelOrders, users, invoices]).relationshipScope([camelOrders], { charBudget: 1, perColumn: 5 });
    expect(scope.map((t) => t.name)).toContain("invoices");
  });

  it("sends matched targets as keys only, and the batch in full", () => {
    const wideUsers = table("public", "users", ["id", "email", "name", "address", "phone"]);
    const scope = new TableIndex([orders, wideUsers, invoices]).relationshipScope([orders], { charBudget: 1, perColumn: 5 });
    expect(scope.find((t) => t.name === "users")?.columns.map((c) => c.name)).toEqual(["id"]);
    expect(scope.find((t) => t.name === "orders")?.columns).toHaveLength(orders.columns.length);
  });

  it("stops adding lower-ranked targets once the budget is spent", () => {
    const many = Array.from({ length: 30 }, (_, i) => table("public", `user_${i}`, ["id"]));
    const index = new TableIndex([orders, ...many]);
    const tight = index.relationshipScope([orders], { charBudget: 1, perColumn: 30 });
    const loose = index.relationshipScope([orders], { charBudget: 1_000, perColumn: 30 });
    expect(tight.length).toBeLessThan(loose.length);
    expect(estimateDbmlChars(loose.filter((t) => t.name !== "orders"))).toBeLessThanOrEqual(1_000);
  });
});

describe("compactTable", () => {
  it("keeps primary and unique key columns and drops the rest", () => {
    const t = table("public", "accounts", ["id", "code", "name", "notes"], { uniqueConstraints: [["code"]] });
    expect(compactTable(t).columns.map((c) => c.name)).toEqual(["id", "code"]);
  });

  it("keeps the first column of a table with no keys", () => {
    const t = table("public", "log", ["at", "message"], { primaryKey: [] });
    expect(compactTable(t).columns.map((c) => c.name)).toEqual(["at"]);
  });
});
