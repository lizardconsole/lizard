import { tool } from "ai";
import { z } from "zod";
import { getClient } from "@/app/api/database";
import { getConnection } from "@/lib/metadata/store";

function safeSerialize(val: any): string {
  return JSON.stringify(
    val,
    (key, value) => (typeof value === "bigint" ? value.toString() : value),
    2,
  );
}

export function createPreviewDataTool() {
  return tool({
    description:
      "Preview up to 5 sample rows of a table to understand the format of columns, check column values, and identify matches.",
    inputSchema: z.object({
      connection: z.string(),
      schema: z.string().optional(),
      table: z.string(),
      columns: z.array(z.string()).optional(),
    }),
    execute: async ({ connection, schema, table, columns }) => {
      const conn = getConnection(connection);
      if (!conn) {
        return `Connection "${connection}" not found.`;
      }
      if (conn.engine !== "postgres" && conn.engine !== "mysql") {
        return `Previewing data is not supported for ${conn.engine} connections.`;
      }

      const s = schema || "public";

      // Build safe quoted SQL query for preview
      let sql = "";
      if (conn.engine === "postgres") {
        const quotedCols = columns && columns.length > 0 ? columns.map((c) => `"${c}"`).join(", ") : "*";
        sql = `SELECT ${quotedCols} FROM "${s}"."${table}" LIMIT 5;`;
      } else if (conn.engine === "mysql") {
        const quotedCols = columns && columns.length > 0 ? columns.map((c) => `\`${c}\``).join(", ") : "*";
        sql = `SELECT ${quotedCols} FROM \`${table}\` LIMIT 5;`;
      }

      try {
        const client = await getClient(conn, "read", "UTC");
        try {
          const res = await client.query(sql);
          if (res.rows.length === 0) {
            return `Table ${s}.${table} is empty (0 rows found).`;
          }
          return `Sample rows from ${s}.${table}:\n\`\`\`json\n${safeSerialize(res.rows)}\n\`\`\``;
        } finally {
          client.release();
        }
      } catch (e) {
        return `Failed to preview table data with database error: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  });
}

export function previewDataLabel(input: any): string {
  const s = input.schema || "public";
  return `Previewing sample data from ${s}.${input.table}`;
}

export function previewDataSummary(output: unknown): string {
  const text = String(output);
  if (text.includes("is empty")) return "empty table";
  if (text.includes("Failed to preview")) return "failed preview";
  return "previewed sample rows";
}
