import { describe, it, expect } from "vitest";
import type { Catalog, ConnectionCatalog, TableInfo } from "@/lib/types";
import { parseDBMLToGraph } from "@/app/api/ai/dbml-graph/parse";
import { catalogToDBML } from "@/lib/introspect/dbml";

describe("AI Enum & Value Hinting", () => {
  it("prints a named enum as its own block with labels as notes", () => {
    const tableWithEnum: TableInfo = {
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
          enum: null,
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
          enum: {
            schema: "public",
            values: ["pending", "completed", "failed", "refunded"],
            labels: { failed: "Payment failed" },
          },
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

    const dbml = catalogToDBML(catalog, {
      connections: ["app_db"],
      resolveConnectionName: () => "app_db",
    });

    expect(dbml).toContain('"transactions"');
    expect(dbml).toContain('Enum "transaction_status" {');
    expect(dbml).toContain("\"failed\" [note: 'Payment failed']");
    expect(dbml).toContain('"status" transaction_status [not null]');

    const [diagramTable] = parseDBMLToGraph([dbml]).tables;
    const status = diagramTable?.fields.find((f) => f.name === "status");
    expect(status?.note).toBe("enum: pending | completed | failed = Payment failed | refunded");
  });
});
