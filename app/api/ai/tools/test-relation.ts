import assert from "node:assert";
import { tool } from "ai";
import { z } from "zod";
import { getClient } from "@/app/api/database";
import type { Catalog } from "@/lib/types";
import { resolveScopedConnection } from "./scoped-connection";

export function createTestRelationTool(catalog: Catalog) {
  return tool({
    description:
      "Test a join hypothesis between two columns in the same connection to verify if the relation actually matches rows. Use this to verify guessed joins.",
    inputSchema: z.object({
      connection: z.string(),
      schema1: z.string().optional(),
      table1: z.string(),
      column1: z.string(),
      schema2: z.string().optional(),
      table2: z.string(),
      column2: z.string(),
    }),
    execute: async (
      { connection, schema1, table1, column1, schema2, table2, column2 },
      { abortSignal: signal },
    ) => {
      assert(signal, "test_relation executed without an abortSignal");
      let conn;
      try {
        conn = resolveScopedConnection(catalog, connection);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
      if (conn.engine !== "postgres" && conn.engine !== "mysql") {
        return `Testing relations is not supported for ${conn.engine} connections.`;
      }

      const s1 = schema1 || "public";
      const s2 = schema2 || "public";

      // Build safe quoted SQL queries for verification
      let sql = "";
      if (conn.engine === "postgres") {
        sql = `SELECT 1 FROM "${s1}"."${table1}" t1 JOIN "${s2}"."${table2}" t2 ON t1."${column1}" = t2."${column2}" LIMIT 5;`;
      } else if (conn.engine === "mysql") {
        sql = `SELECT 1 FROM \`${table1}\` t1 JOIN \`${table2}\` t2 ON t1.\`${column1}\` = t2.\`${column2}\` LIMIT 5;`;
      }

      try {
        const client = await getClient(conn, "read", "UTC", { signal });
        try {
          const res = await client.query(sql, undefined, { signal });
          const matchCount = res.rows.length;
          if (matchCount === 0) {
            return `Hypothesis tested: joining ${s1}.${table1}.${column1} with ${s2}.${table2}.${column2} yielded 0 matching rows. The relationship is likely invalid or has no data.`;
          }
          return `Hypothesis tested: joining ${s1}.${table1}.${column1} with ${s2}.${table2}.${column2} yielded matching rows (found ${matchCount} matches in sample). The relationship appears valid.`;
        } finally {
          client.release();
        }
      } catch (e) {
        return `Hypothesis test failed with database error: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  });
}

export function testRelationLabel(input: any): string {
  const s1 = input.schema1 || "public";
  const s2 = input.schema2 || "public";
  return `Testing join hypothesis: ${s1}.${input.table1}.${input.column1} = ${s2}.${input.table2}.${input.column2}`;
}

export function testRelationSummary(output: unknown): string {
  return String(output);
}
