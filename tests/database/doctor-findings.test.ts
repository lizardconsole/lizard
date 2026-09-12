import { describe, it, expect } from "vitest";
import { DoctorFindings } from "@/lib/ai/doctor-findings";
import { TableIndex, batchTables, unresolvedForeignKeyColumns } from "@/lib/ai/doctor-batches";
import type { ColumnInfo, TableInfo, TableOverride, VirtualFk } from "@/lib/types";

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

function table(schema: string, name: string, columns: string[], over: Partial<TableInfo> = {}): TableInfo {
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
    expect(accepted[0].label).toBe("Orders");
    expect(accepted[0].tags).toEqual(["billing", "a", "b"]);
  });

  it("drops unknown tables, empty labels and duplicates", () => {
    const filter = findings();
    expect(filter.acceptTables([{ schema: "public", table: "ghost", label: "Ghost", tags: [], note: "" }])).toEqual([]);
    expect(filter.acceptTables([{ schema: "public", table: "orders", label: "   ", tags: [], note: "" }])).toEqual([]);
    expect(
      filter.acceptTables([{ schema: "public", table: "orders", label: "Orders", tags: [], note: "" }]),
    ).toHaveLength(1);
    expect(filter.acceptTables([{ schema: "public", table: "orders", label: "Orders", tags: [], note: "" }])).toEqual(
      [],
    );
  });

  it("drops a proposal that matches the override already stored", () => {
    const stored = [override({ label: "Orders", tags: ["billing"] })];
    expect(
      findings(stored).acceptTables([
        { schema: "public", table: "orders", label: "Orders", tags: ["Billing"], note: "" },
      ]),
    ).toEqual([]);
  });

  it("keeps a proposal that adds a tag to an existing label", () => {
    const stored = [override({ label: "Orders", tags: ["billing"] })];
    const accepted = findings(stored).acceptTables([
      { schema: "public", table: "orders", label: "Orders", tags: ["billing", "revenue"], note: "" },
    ]);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].tags).toEqual(["billing", "revenue"]);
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

  it("treats undeclared id-suffixed columns as reference candidates", () => {
    expect(unresolvedForeignKeyColumns(orders)).toEqual(["user_id", "cust_id"]);
  });
});
