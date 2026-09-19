import { describe, it, expect } from "vitest";
import type { Catalog, ConnectionCatalog, TableInfo } from "@/lib/types";
import { catalogToDbml } from "@/lib/introspect/dbml";

describe("AI Enum & Value Hinting", () => {
  it("inlines exact quoted enum values in DBML notes", () => {
    const tableWithEnum: TableInfo = {
      schema: "public",
      name: "transactions",
      kind: "table",
      comment: "User transactions",
      rowEstimate: 500,
      columns: [
        {
          name: "id",
          dataType: "uuid",
          udtName: "uuid",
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
          name: "status",
          dataType: "text",
          udtName: "transaction_status",
          nullable: false,
          default: null,
          isGenerated: false,
          ordinal: 2,
          comment: null,
          enumValues: ["pending", "completed", "failed", "refunded"],
          enumSchema: "public",
          arrayElementEnumSchema: null,
          maxLength: null,
          numeric: null,
        },
      ],
      primaryKey: ["id"],
      foreignKeys: [],
      uniqueConstraints: [],
      checkConstraints: [],
      indexedColumns: [],
      indexes: [],
    };

    const mockConn: ConnectionCatalog = {
      connectionId: "conn-enum",
      connectionName: "app_db",
      engine: "postgres",
      database: "app",
      fetchedAt: new Date().toISOString(),
      schemas: [{ name: "public", tables: [tableWithEnum] }],
    };

    const catalog: Catalog = {
      connections: [mockConn],
      virtualFks: [],
    };

    const dbml = catalogToDbml(catalog, {
      scope: ["app_db"],
      resolveConnectionName: () => "app_db",
    });

    expect(dbml).toContain('"transactions"');
    expect(dbml).toContain("enum: pending | completed | failed | refunded");
  });
});
