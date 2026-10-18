import assert from "node:assert";
import { tool } from "ai";
import { z } from "zod";
import { getClient } from "@/app/api/database";
import { getDriver } from "@/app/api/database/registry";
import { getConnection } from "@/lib/metadata/store";
import type { Catalog } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { resolveScopedConnection, resolveScopedTable, resolveScopedColumns } from "./scoped-connection";
import { quoteTableIdent, runReadOnlyQuery } from "./safe-query";
import { cached, hashKey } from "@/lib/cache";
import { AI_TOOL_CACHE_TTL_SECONDS } from "./tool-cache";

export function createTestRelationTool(catalog: Catalog | OnDemandCatalog) {
  return tool({
    description: "Test a join hypothesis between two columns in the same connection — confirms it actually matches rows.",
    inputSchema: z.object({
      connection: z.string(),
      schema1: z.string().optional(),
      table1: z.string(),
      column1: z.string(),
      schema2: z.string().optional(),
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

      const s1 = schema1 || getDriver(conn.engine).defaultSchema(conn);
      const s2 = schema2 || getDriver(conn.engine).defaultSchema(conn);

      try {
        const found1 = await resolveScopedTable(catalog, connection, s1, table1);
        resolveScopedColumns(found1, [column1]);
        const found2 = await resolveScopedTable(catalog, connection, s2, table2);
        resolveScopedColumns(found2, [column2]);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }

      const q = (name: string) => quoteTableIdent(conn.engine, name);
      const t1 = conn.engine === "mysql" ? q(table1) : `${q(s1)}.${q(table1)}`;
      const t2 = conn.engine === "mysql" ? q(table2) : `${q(s2)}.${q(table2)}`;
      const sql = `SELECT 1 FROM ${t1} t1 JOIN ${t2} t2 ON t1.${q(column1)} = t2.${q(column2)} LIMIT 5`;

      try {
        return await cached(
          ["ai-test-relation", hashKey(conn.id, s1, table1, column1, s2, table2, column2)],
          async () => {
            const client = await getClient(conn, "read", "UTC", { signal });
            try {
              const res = await runReadOnlyQuery(client, conn.engine, sql, signal);
              const matchCount = res.rows.length;
              if (matchCount === 0) {
                return `Hypothesis tested: joining ${s1}.${table1}.${column1} with ${s2}.${table2}.${column2} yielded 0 matching rows. The relationship is likely invalid or has no data.`;
              }
              return `Hypothesis tested: joining ${s1}.${table1}.${column1} with ${s2}.${table2}.${column2} yielded matching rows (found ${matchCount} matches in sample). The relationship appears valid.`;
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
  const conn = await getConnection(input.connection);
  const defaultSchema = conn ? getDriver(conn.engine).defaultSchema(conn) : "public";
  const s1 = input.schema1 || defaultSchema;
  const s2 = input.schema2 || defaultSchema;
  return `Testing join hypothesis: ${s1}.${input.table1}.${input.column1} = ${s2}.${input.table2}.${input.column2}`;
}

export function testRelationSummary(output: unknown): string {
  return String(output);
}
