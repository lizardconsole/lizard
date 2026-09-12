import { describe, it, expect } from "vitest";
import { catalogToDbml, tablesToDbml, virtualFksToDbml } from "@/lib/introspect/dbml";
import type { Catalog, ColumnInfo, TableInfo, VirtualFk } from "@/lib/types";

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

const customers = table("customers", [
  column("id", { udtName: "int8", nullable: false }),
  column("email", { udtName: "citext", nullable: false }),
]);

const orders = table(
  "orders",
  [
    column("id", { udtName: "int8", nullable: false }),
    column("customer_id", { udtName: "int8", nullable: false }),
    column("status", { enumValues: ["paid", "refunded"] }),
  ],
  {
    uniqueConstraints: [["id"]],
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

describe("catalog to DBML mapping", () => {
  it("carries not-null, primary key and unique through to the field settings", () => {
    const dbml = tablesToDbml([customers]);
    expect(dbml).toContain("pk");
    expect(dbml).toContain("not null");
  });

  it("includes column defaults as DBML expressions", () => {
    const withDefaults = table("items", [
      column("id", { udtName: "int8", nullable: false }),
      column("created_at", { udtName: "timestamptz", default: "now()" }),
      column("status", { default: "'pending'" }),
    ]);
    const dbml = tablesToDbml([withDefaults]);
    expect(dbml).toContain("default: `now()`");
    expect(dbml).toContain("default: `'pending'`");
  });

  it("handles composite primary keys in an indexes block", () => {
    const compositePk = table(
      "order_items",
      [
        column("order_id", { udtName: "int8", nullable: false }),
        column("item_id", { udtName: "int8", nullable: false }),
        column("quantity", { udtName: "int4", nullable: false }),
      ],
      { primaryKey: ["order_id", "item_id"] },
    );
    const dbml = tablesToDbml([compositePk]);
    expect(dbml).toMatch(/Indexes\s*\{\s*\(order_id, item_id\) \[pk/);
  });

  it("handles composite unique constraints in an indexes block", () => {
    const compositeUnique = table(
      "org_members",
      [
        column("id", { udtName: "int8", nullable: false }),
        column("org_id", { udtName: "uuid", nullable: false }),
        column("user_id", { udtName: "uuid", nullable: false }),
      ],
      { uniqueConstraints: [["org_id", "user_id"]] },
    );
    const dbml = tablesToDbml([compositeUnique]);
    expect(dbml).toMatch(/Indexes\s*\{\s*\(org_id, user_id\) \[unique/);
  });

  it("includes non-enum check constraints in the table note", () => {
    const withCheck = table("accounts", [column("balance", { udtName: "numeric" })], {
      checkConstraints: [{ name: "positive_balance", expression: "balance >= 0", inColumn: null, inValues: null }],
    });
    const dbml = tablesToDbml([withCheck]);
    expect(dbml).toContain("check: balance >= 0");
  });

  it("puts enum values in the column note, where DBML has nowhere else for them", () => {
    expect(tablesToDbml([orders, customers])).toContain("enum: paid | refunded");
  });

  it("emits a real Ref when both ends of a foreign key are in the document", () => {
    const dbml = tablesToDbml([orders, customers]);
    expect(dbml).toMatch(/Ref[^\n]*orders/);
    expect(dbml).toContain("orders_customer_fk");
  });

  it("keeps a foreign key whose target table is out of scope as a column note", () => {
    // DBML can only express a Ref between two tables it can see, and dropping
    // the key outright would hide the one hint that a join exists at all.
    const dbml = tablesToDbml([orders]);
    expect(dbml).not.toMatch(/^Ref/m);
    expect(dbml).toContain("fk → public.customers.id");
  });

  it("skips an index naming a column the table does not have", () => {
    const broken = table("t", [column("id", { nullable: false })], {
      indexes: [{ name: "bad_idx", columns: ["nope"], unique: false, primary: false, partial: false, method: "btree" }],
    });
    expect(() => tablesToDbml([broken])).not.toThrow();
    expect(tablesToDbml([broken])).not.toContain("bad_idx");
  });
});

describe("virtual relationships in DBML", () => {
  const vfk: VirtualFk = {
    id: "v1",
    fromConnection: "c1",
    fromSchema: "public",
    fromTable: "invoices",
    toConnection: "c1",
    toSchema: "public",
    toTable: "orders",
    pairs: [{ from: "order_ref", to: "id" }],
    constants: [],
    joinHint: null,
    label: "Invoice → Order",
  };

  const options = { resolveConnectionName: () => "shop", inScope: () => true };

  it("marks the relationship as virtual in a comment, not just as a Ref", () => {
    const dbml = virtualFksToDbml([vfk], options);
    expect(dbml).toContain("// VIRTUAL RELATIONSHIP");
    expect(dbml).toContain("no foreign key exists in the database");
    expect(dbml).toContain("Ref:");
  });

  it("spells out the join columns and the label", () => {
    const dbml = virtualFksToDbml([vfk], options);
    expect(dbml).toContain("order_ref = id");
    expect(dbml).toContain("Invoice → Order");
  });

  it("describes a cross-connection relationship without emitting an unjoinable Ref", () => {
    const cross: VirtualFk = { ...vfk, toConnection: "c2" };
    const resolve = (id: string) => (id === "c1" ? "shop" : "billing");
    const dbml = virtualFksToDbml([cross], { resolveConnectionName: resolve, inScope: () => true });
    expect(dbml).toContain("// VIRTUAL RELATIONSHIP");
    expect(dbml).toContain("billing.public.orders");
    expect(dbml).not.toContain("Ref:");
  });

  it("drops relationships whose far end is out of scope", () => {
    expect(virtualFksToDbml([vfk], { ...options, inScope: () => false })).toBe("");
  });
});

describe("catalogToDbml", () => {
  const catalog: Catalog = {
    connections: [
      {
        connectionId: "c1",
        connectionName: "shop",
        engine: "postgres",
        database: "shop",
        schemas: [{ name: "public", tables: [orders, customers] }],
        fetchedAt: new Date().toISOString(),
      },
      {
        connectionId: "c2",
        connectionName: "broken",
        engine: "postgres",
        database: "broken",
        schemas: [],
        fetchedAt: new Date().toISOString(),
        error: "connection refused",
      },
    ],
    virtualFks: [],
  };

  it("names each connection in a comment and skips the ones that failed", () => {
    const dbml = catalogToDbml(catalog, { resolveConnectionName: (id) => id });
    expect(dbml).toContain('// connection "shop"');
    expect(dbml).not.toContain("broken");
  });

  it("honours the scope filter", () => {
    expect(catalogToDbml(catalog, { scope: ["other"], resolveConnectionName: (id) => id })).toBe("");
  });
});

describe("catalogToDbml with virtual FKs", () => {
  const invoices = table("invoices", [
    column("id", { udtName: "int8", nullable: false }),
    column("order_ref", { udtName: "int8", nullable: false }),
  ]);

  const sameConnVfk: VirtualFk = {
    id: "v1",
    fromConnection: "c1",
    fromSchema: "public",
    fromTable: "invoices",
    toConnection: "c1",
    toSchema: "public",
    toTable: "orders",
    pairs: [{ from: "order_ref", to: "id" }],
    constants: [],
    joinHint: null,
    label: "Invoice → Order",
  };

  function catalogWith(virtualFks: VirtualFk[]): Catalog {
    return {
      connections: [
        {
          connectionId: "c1",
          connectionName: "shop",
          engine: "postgres",
          database: "shop",
          schemas: [{ name: "public", tables: [invoices, orders, customers] }],
          fetchedAt: new Date().toISOString(),
        },
        {
          connectionId: "c2",
          connectionName: "billing",
          engine: "postgres",
          database: "billing",
          schemas: [{ name: "public", tables: [orders] }],
          fetchedAt: new Date().toISOString(),
        },
      ],
      virtualFks,
    };
  }

  it("emits a real bare Ref for a same-connection virtual FK, with the virtual marker on the field note instead", () => {
    const dbml = catalogToDbml(catalogWith([sameConnVfk]), {
      resolveConnectionName: (id) => (id === "c1" ? "shop" : "billing"),
    });
    expect(dbml).toMatch(/^Ref: "public"\."invoices"\."order_ref" > "public"\."orders"\."id"$/m);
    expect(dbml).not.toContain("// VIRTUAL RELATIONSHIP");
    expect(dbml).toMatch(/"order_ref" int8 \[not null, note: '[^']*VIRTUAL RELATIONSHIP/);
    expect(dbml).toContain("Invoice → Order");
  });

  it("notes both sides of a cross-connection virtual FK without faking a Ref", () => {
    const cross: VirtualFk = { ...sameConnVfk, toConnection: "c2" };
    const dbml = catalogToDbml(catalogWith([cross]), {
      resolveConnectionName: (id) => (id === "c1" ? "shop" : "billing"),
    });
    expect(dbml).not.toContain("Ref:");
    expect(dbml).toMatch(/"order_ref" int8 \[not null, note: '[^']*join to billing\.public\.orders\.id/);
    expect(dbml).toMatch(/"id" int8 \[unique, pk, not null, note: '[^']*join to shop\.public\.invoices\.order_ref/);
  });

  it("still falls back to the comment form for a multi-pair virtual FK", () => {
    const composite: VirtualFk = {
      ...sameConnVfk,
      pairs: [
        { from: "order_ref", to: "id" },
        { from: "order_ref", to: "id" },
      ],
    };
    const dbml = catalogToDbml(catalogWith([composite]), {
      resolveConnectionName: (id) => (id === "c1" ? "shop" : "billing"),
    });
    expect(dbml).toContain("// VIRTUAL RELATIONSHIP");
  });
});
