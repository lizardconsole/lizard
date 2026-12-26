import assert from "node:assert";
import { tool } from "ai";
import { z } from "zod";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import type { Catalog } from "@/lib/types";
import { optional } from "@/lib/zod";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { resolveScopedConnection, resolveScopedTable, resolveScopedColumns } from "./scoped-connection";
import { runReadOnlyQuery } from "./safe-query";
import { cached, hashKey } from "@/lib/cache";
import { qualifiedName } from "@/lib/utils";
import { AI_TOOL_CACHE_TTL_SECONDS } from "./tool-cache";

export function createTestRelationTool(catalog: Catalog | OnDemandCatalog) {
  return tool({
    description: "Test a join hypothesis between two columns in the same connection — confirms it actually matches rows.",
    inputSchema: z.object({
      connection: z.string(),
      schema1: optional(z.string()),
      table1: z.string(),
      column1: z.string(),
      schema2: optional(z.string()),
      table2: z.string(),
      column2: z.string(),
    }),
    async execute({ connection, schema1, table1, column1, schema2, table2, column2 }, { abortSignal: signal }) {
      assert(signal, "test_relation executed without an abortSignal");
      let conn;
      try {
        conn = await resolveScopedConnection(catalog, connection);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
      if (conn.engine !== "postgres" && conn.engine !== "mysql") {
        return `Testing relations is not supported for ${conn.engine} connections.`;
      }

      const s1 = schema1 ?? null;
      const s2 = schema2 ?? null;
      const left = qualifiedName(s1, table1, column1);
      const right = qualifiedName(s2, table2, column2);

      try {
        const found1 = await resolveScopedTable(catalog, connection, s1, table1);
        resolveScopedColumns(found1, [column1]);
        const found2 = await resolveScopedTable(catalog, connection, s2, table2);
        resolveScopedColumns(found2, [column2]);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }

      const dialect = getDialect(conn.engine);
      const t1 = dialect.tableRef(conn.name, s1, table1);
      const t2 = dialect.tableRef(conn.name, s2, table2);
      const sql = `SELECT 1 FROM ${t1} t1 JOIN ${t2} t2 ON t1.${dialect.ident(column1)} = t2.${dialect.ident(column2)} LIMIT 5`;

      try {
        return await cached(
          ["ai-test-relation", hashKey(conn.id, s1, table1, column1, s2, table2, column2)],
          async () => {
            const client = await getClient(conn, "read", "UTC", { signal });
            try {
              const res = await runReadOnlyQuery(client, conn.engine, sql, signal);
              const matchCount = res.rows.length;
              if (matchCount === 0) {
                return `Hypothesis tested: joining ${left} with ${right} yielded 0 matching rows. The relationship is likely invalid or has no data.`;
              }
              return `Hypothesis tested: joining ${left} with ${right} yielded matching rows (found ${matchCount} matches in sample). The relationship appears valid.`;
            } finally {
              client.release();
            }
          },
          { ttl: AI_TOOL_CACHE_TTL_SECONDS },
        );
      } catch (e) {
        return `Hypothesis test failed with database error: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  });
}

export async function testRelationLabel(input: any): Promise<string> {
  return `Testing join hypothesis: ${qualifiedName(input.schema1, input.table1, input.column1)} = ${qualifiedName(input.schema2, input.table2, input.column2)}`;
}

export function testRelationSummary(output: unknown): string {
  return String(output);
}
