import { describe, it, expect } from "vitest";
import { Parser } from "@dbml/core";
import { catalogToDBML, connectionSchemaDBML, tablesToDBML, virtualFkRefs } from "@/lib/introspect/dbml";
import { parseDBMLToGraph } from "@/app/api/ai/dbml-graph/parse";
import type { Catalog, ColumnInfo, SchemaTable, VirtualFk } from "@/lib/types";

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
    enum: null,
    maxLength: null,
    numeric: null,
    ...over,
  };
}

function table(name: string, columns: ColumnInfo[], over: Partial<SchemaTable> = {}): SchemaTable {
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
    column("status", { enum: { schema: null, values: ["paid", "refunded"], labels: {} } }),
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
    const dbml = tablesToDBML([customers]);
    expect(dbml).toContain("pk");
    expect(dbml).toContain("not null");
  });

  it("renders an index that names the same column twice instead of throwing", () => {
    const sessions = table("sessions", [column("_id"), column("agent")], {
      primaryKey: ["_id"],
      indexes: [
        { name: "agent.id_1_agent.name_1", columns: ["agent", "agent"], unique: false, primary: false, method: "btree", partial: false },
      ],
    });
    const dbml = tablesToDBML([sessions]);
    expect(dbml).toContain("agent.id_1_agent.name_1");
    expect(dbml.match(/agent\.id_1_agent\.name_1/g)).toHaveLength(1);
  });

  it("includes column defaults as DBML expressions", () => {
    const withDefaults = table("items", [
      column("id", { udtName: "int8", nullable: false }),
      column("created_at", { udtName: "timestamptz", default: "now()" }),
      column("status", { default: "'pending'" }),
    ]);
    const dbml = tablesToDBML([withDefaults]);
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
    const dbml = tablesToDBML([compositePk]);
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
    const dbml = tablesToDBML([compositeUnique]);
    expect(dbml).toMatch(/Indexes\s*\{\s*\(org_id, user_id\) \[unique/);
  });

  it("includes non-enum check constraints in the table note", () => {
    const withCheck = table("accounts", [column("balance", { udtName: "numeric" })], {
      checkConstraints: [{ name: "positive_balance", expression: "balance >= 0", inColumn: null, inValues: null }],
    });
    const dbml = tablesToDBML([withCheck]);
    expect(dbml).toContain("check: balance >= 0");
  });

  it("puts enum values in the column note, where DBML has nowhere else for them", () => {
    expect(tablesToDBML([orders, customers])).toContain("enum: paid | refunded");
  });

  it("emits a real Ref when both ends of a foreign key are in the document", () => {
    const dbml = tablesToDBML([orders, customers]);
    expect(dbml).toMatch(/Ref[^\n]*orders/);
    expect(dbml).toContain("orders_customer_fk");
  });

  it("keeps a foreign key whose target table is out of scope as a column note", () => {
    const dbml = tablesToDBML([orders]);
    expect(dbml).not.toMatch(/^Ref/m);
    expect(dbml).toContain("fk → public.customers.id");
  });

  it("skips an index naming a column the table does not have", () => {
    const broken = table("t", [column("id", { nullable: false })], {
      indexes: [{ name: "bad_idx", columns: ["nope"], unique: false, primary: false, partial: false, method: "btree" }],
    });
    expect(() => tablesToDBML([broken])).not.toThrow();
    expect(tablesToDBML([broken])).not.toContain("bad_idx");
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

  it("renders as a plain DBML Ref named by its label, with no virtual marker", () => {
    expect(virtualFkRefs([vfk], options)).toBe('Ref invoice_order: "public"."invoices"."order_ref" > "public"."orders"."id"');
  });

  it("uses DBML's composite syntax for multi-column relationships", () => {
    const composite: VirtualFk = {
      ...vfk,
      label: null,
      pairs: [
        { from: "order_ref", to: "id" },
        { from: "tenant", to: "tenant" },
      ],
    };
    expect(virtualFkRefs([composite], options)).toBe(
      'Ref: "public"."invoices".("order_ref", "tenant") > "public"."orders".("id", "tenant")',
    );
  });

  it("keeps required constants and join hints, since they change the join", () => {
    const constrained: VirtualFk = {
      ...vfk,
      label: null,
      constants: [{ side: "target", toColumn: "kind", value: "sale" }],
      joinHint: "latest row only",
    } as VirtualFk;
    expect(virtualFkRefs([constrained], options)).toContain("// also require orders.kind = 'sale'; hint: latest row only");
  });

  it("qualifies the schema with the connection when the two sides live in different connections", () => {
    const cross: VirtualFk = { ...vfk, label: null, toConnection: "c2" };
    const resolve = (id: string) => (id === "c1" ? "shop" : "billing");
    expect(virtualFkRefs([cross], { resolveConnectionName: resolve, inScope: () => true })).toBe(
      'Ref: "shop.public"."invoices"."order_ref" > "billing.public"."orders"."id"',
    );
  });

  it("drops relationships whose far end is out of scope", () => {
    expect(virtualFkRefs([vfk], { ...options, inScope: () => false })).toBe("");
  });
});

describe("connectionSchemaDBML", () => {
  const shop = {
    connectionId: "c1",
    connectionName: "shop",
    engine: "postgres" as const,
    database: "shop",
    schemas: [{ name: "public", tables: [orders, customers, table("empty", [])] }],
    fetchedAt: new Date().toISOString(),
  };
  const vfk: VirtualFk = {
    id: "v1",
    fromConnection: "c1",
    fromSchema: "public",
    fromTable: "orders",
    toConnection: "c1",
    toSchema: "public",
    toTable: "customers",
    pairs: [{ from: "status", to: "email" }],
    constants: [],
    joinHint: null,
    label: "Order customer",
  };
  const duplicateOfRealFk: VirtualFk = { ...vfk, id: "v2", label: "Same as FK", pairs: [{ from: "customer_id", to: "id" }] };

  it("exports the real structure with enum values but without the AI-only row counts", () => {
    const dbml = connectionSchemaDBML(shop, []);
    expect(dbml).toContain('// connection "shop" — postgres database "shop"');
    expect(dbml).toContain('Table "customers"');
    expect(dbml).toContain("Ref");
    expect(dbml).not.toContain("rows");
    expect(dbml).toContain("enum: paid | refunded");
    expect(dbml).not.toContain('"empty"');
  });

  it("exports Lizard's virtual relationships as ordinary foreign keys", () => {
    const dbml = connectionSchemaDBML(shop, [vfk]);
    expect(dbml).not.toContain("Virtual relationships");
    expect(dbml).toContain('Ref "order_customer":"customers"."email" < "orders"."status"');
    expect(() => Parser.parse(dbml, "dbml")).not.toThrow();
  });

  it("skips a virtual relationship that repeats a real foreign key, which DBML would reject", () => {
    const dbml = connectionSchemaDBML(shop, [vfk, duplicateOfRealFk]);
    expect(dbml).not.toContain("same_as_fk");
    expect(() => Parser.parse(dbml, "dbml")).not.toThrow();
  });

  it("says so when the connection has no readable tables", () => {
    expect(connectionSchemaDBML({ ...shop, schemas: [] }, [])).toContain("// no readable tables");
  });

  it("writes tables of a connection without schemas by bare name", () => {
    const bare = (t: typeof orders) => ({
      ...t,
      schema: null,
      foreignKeys: t.foreignKeys.map((fk) => ({ ...fk, referencedSchema: null })),
    });
    const mysql = { ...shop, engine: "mysql" as const, schemas: [{ name: null, tables: [bare(orders), bare(customers)] }] };
    const dbml = connectionSchemaDBML(mysql, [{ ...vfk, fromSchema: null, toSchema: null }]);
    expect(dbml).not.toContain('"public".');
    expect(dbml).toContain('Table "orders"');
    expect(dbml).toContain('Ref "order_customer":"customers"."email" < "orders"."status"');
    expect(() => Parser.parse(dbml, "dbml")).not.toThrow();
  });

  it("writes a virtual relationship between tables without schemas by bare name", () => {
    const local = { ...vfk, label: null, fromSchema: null, toSchema: null };
    const resolve = (id: string) => (id === "c1" ? "shop" : "billing");
    expect(virtualFkRefs([local], { resolveConnectionName: resolve, inScope: () => true })).toBe(
      'Ref: "orders"."status" > "customers"."email"',
    );
    expect(virtualFkRefs([{ ...local, toConnection: "c2" }], { resolveConnectionName: resolve, inScope: () => true })).toBe(
      'Ref: "shop"."orders"."status" > "billing"."customers"."email"',
    );
  });
});

describe("catalogToDBML", () => {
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
    const dbml = catalogToDBML(catalog, { connections: undefined,resolveConnectionName: (id) => id });
    expect(dbml).toContain('// connection "shop"');
    expect(dbml).not.toContain("broken");
  });

  it("honours the connections filter", () => {
    expect(catalogToDBML(catalog, { connections: ["other"], resolveConnectionName: (id) => id })).toBe("");
  });
});

describe("catalogToDBML with virtual FKs", () => {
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

  const resolveConnectionName = (id: string) => (id === "c1" ? "shop" : "billing");

  it("qualifies a same-connection virtual relationship with its connection in a multi-connection document", () => {
    const dbml = catalogToDBML(catalogWith([sameConnVfk]), { connections: undefined,resolveConnectionName });
    expect(dbml).toMatch(/^Ref invoice_order: "shop\.public"\."invoices"\."order_ref" > "shop\.public"\."orders"\."id"$/m);
    expect(dbml).toContain('Table "shop.public"."invoices"');
    expect(dbml).not.toMatch(/VIRTUAL/i);
    expect(dbml).toMatch(/"order_ref" int8 \[not null\]/);
  });

  it("emits a cross-connection relationship as a Ref with connection-qualified schemas", () => {
    const cross: VirtualFk = { ...sameConnVfk, label: null, toConnection: "c2" };
    const dbml = catalogToDBML(catalogWith([cross]), { connections: undefined,resolveConnectionName });
    expect(dbml).toMatch(/^Ref: "shop\.public"\."invoices"\."order_ref" > "billing\.public"\."orders"\."id"$/m);
    expect(dbml).not.toMatch(/VIRTUAL/i);
  });

  it("still yields a diagram graph for cross-connection refs", () => {
    const cross: VirtualFk = { ...sameConnVfk, label: null, toConnection: "c2" };
    const graph = parseDBMLToGraph([catalogToDBML(catalogWith([cross]), { connections: undefined,resolveConnectionName })]);
    expect(graph.tables.length).toBeGreaterThan(0);
  });
});
