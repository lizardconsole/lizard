import { describe, it, expect, beforeAll } from "vitest";
import type { Catalog } from "@/lib/types";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("scope-test");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { OnDemandCatalog } = await import("@/lib/introspect/scope-expansion");
const { getRelations } = await import("@/app/api/ai/tools/get-relations");
const store = await import("@/lib/metadata/store");

describe("OnDemandCatalog keeps to the selected connections", () => {
  let mockCatalog: Catalog;

  beforeAll(async () => {
    await store.initMetadataDb();
    const c1 = await store.addConnection({
      name: "shop",
      engine: "postgres",
      database: "shop_db",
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
    const c2 = await store.addConnection({
      name: "billing",
      engine: "postgres",
      database: "billing_db",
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
    await store.addConnection({
      name: "inventory",
      engine: "postgres",
      database: "inventory_db",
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
    const cDisabled = await store.addConnection({
      name: "disabled_conn",
      engine: "postgres",
      database: "disabled_db",
      host: "localhost",
      port: 5432,
      readUser: "postgres",
      readPassword: "pw",
      writeUser: null,
      writePassword: null,
      ssl: false,
      readOnly: false,
      disabled: true,
      allowedSchemas: null,
      options: null,
    });

    const vfk1 = await store.addVirtualFk({
      fromConnection: c1.id,
      fromSchema: "public",
      fromTable: "invoices",
      toConnection: c2.id,
      toSchema: "public",
      toTable: "orders",
      pairs: [{ from: "order_id", to: "id" }],
      constants: [],
      joinHint: null,
      label: null,
    });

    await store.addVirtualFk({
      fromConnection: c2.id,
      fromSchema: "public",
      fromTable: "orders",
      toConnection: cDisabled.id,
      toSchema: "public",
      toTable: "logs",
      pairs: [{ from: "id", to: "order_id" }],
      constants: [],
      joinHint: null,
      label: null,
    });

    mockCatalog = {
      connections: [
        {
          connectionId: c1.id,
          connectionName: "shop",
          engine: "postgres",
          database: "shop_db",
          schemas: [
            {
              name: "public",
              tables: [
                {
                  name: "invoices",
                  schema: "public",
                  kind: "table",
                  comment: null,
                  rowEstimate: 100,
                  primaryKey: ["id"],
                  foreignKeys: [],
                  columns: [
                    {
                      name: "id",
                      dataType: "int",
                      udtName: "int4",
                      nullable: false,
                      default: null,
                      isGenerated: false,
                      ordinal: 1,
                      comment: null,
                      enumValues: null,
                      enumSchema: null,
                      arrayElementEnumSchema: null,
                      maxLength: null,
                      numeric: null,
                    },
                    {
                      name: "order_id",
                      dataType: "int",
                      udtName: "int4",
                      nullable: false,
                      default: null,
                      isGenerated: false,
                      ordinal: 2,
                      comment: null,
                      enumValues: null,
                      enumSchema: null,
                      arrayElementEnumSchema: null,
                      maxLength: null,
                      numeric: null,
                    },
                  ],
                  indexedColumns: ["id"],
                  indexes: [],
                  uniqueConstraints: [],
                  checkConstraints: [],
                },
              ],
            },
          ],
          fetchedAt: new Date().toISOString(),
          tags: [],
          description: null,
        },
      ],
      virtualFks: [
        {
          id: vfk1.id,
          fromConnection: c1.id,
          fromSchema: "public",
          fromTable: "invoices",
          toConnection: c2.id,
          toSchema: "public",
          toTable: "orders",
          pairs: [{ from: "order_id", to: "id" }],
          constants: [],
          joinHint: null,
          label: null,
        },
      ],
    };
  });

  it("keeps to the selected connections", async () => {
    const onDemand = new OnDemandCatalog(mockCatalog, ["shop"]);
    expect(onDemand.initialScope).toEqual(["shop"]);
    expect(await onDemand.allInScopeConnections()).toEqual(["shop"]);
  });

  it("never loads a connection outside the scope, even one linked by a virtual relationship", async () => {
    const onDemand = new OnDemandCatalog(mockCatalog, ["shop"]);
    expect(await onDemand.findTable("billing", "public", "orders")).toBeNull();
    expect(onDemand.catalog.connections.map((c) => c.connectionName)).toEqual(["shop"]);
  });

  it("doesn't offer a virtual relationship to a connection outside the selection", async () => {
    const onDemand = new OnDemandCatalog(mockCatalog, ["shop"]);
    const result = await getRelations(onDemand.catalog, [{ connection: "shop", schema: "public", table: "invoices" }]);
    expect(result).not.toContain("billing");
  });

  it("describes existing in-scope tables in DBML format", async () => {
    const onDemand = new OnDemandCatalog(mockCatalog, ["shop"]);
    const result = await onDemand.describeTable([{ connection: "shop", schema: "public", table: "invoices" }]);
    expect(result).toContain('Table "invoices"');
    expect(result).toContain('"order_id" int4');
  });

  it("says a connection outside the selection has to be selected", async () => {
    const onDemand = new OnDemandCatalog(mockCatalog, ["shop"]);
    const result = await onDemand.describeTable([{ connection: "billing", schema: "public", table: "orders" }]);
    expect(result).toContain('connection "billing" is not in the selected scope — select it to query it');
  });

  it("reports a missing table on a selected connection", async () => {
    const onDemand = new OnDemandCatalog(mockCatalog, ["shop"]);
    const result = await onDemand.describeTable([{ connection: "shop", schema: "public", table: "ghost" }]);
    expect(result).toContain("no such table: shop.public.ghost");
  });
});
