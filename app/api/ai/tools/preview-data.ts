import assert from "node:assert";
import Papa from "papaparse";
import { tool } from "ai";
import { z } from "zod";
import { getClient } from "@/app/api/database";
import { getDriver } from "@/app/api/database/registry";
import { getConnection } from "@/lib/metadata/store";
import type { Catalog } from "@/lib/types";
import { normalizeCellValue } from "@/lib/csv-value";
import { resolveScopedConnection } from "./scoped-connection";

const DEFAULT_PAGE_SIZE = 5;
const MAX_PAGE_SIZE = 20;

// CSV, not JSON — same normalizeCellValue/papaparse pair lib/exports/writers.ts
// uses, applied here to cut sample-data tokens fed to the model.
function safeSerialize(rows: Record<string, unknown>[]): string {
  const fields = Object.keys(rows[0]);
  const data = rows.map((row) => fields.map((f) => normalizeCellValue(row[f])));
  return Papa.unparse({ fields, data });
}

export function createPreviewDataTool(catalog: Catalog) {
  return tool({
    description: `Page through sample rows of a table/collection (limit/offset, up to ${MAX_PAGE_SIZE} rows per page) on any connected engine — postgres, mysql, or mongo — to understand the format of columns, check values, and identify matches.`,
    inputSchema: z.object({
      connection: z.string(),
      schema: z.string().optional(),
      table: z.string(),
      columns: z.array(z.string()).optional(),
      limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional(),
      offset: z.number().int().min(0).optional(),
    }),
    execute: async ({ connection, schema, table, columns, limit, offset }, { abortSignal: signal }) => {
      assert(signal, "preview_data executed without an abortSignal");
      let conn;
      try {
        conn = resolveScopedConnection(catalog, connection);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }

      const s = schema || getDriver(conn.engine).defaultSchema(conn);
      // limit is already capped at MAX_PAGE_SIZE by the zod schema above.
      const pageSize = limit ?? DEFAULT_PAGE_SIZE;
      const start = offset ?? 0;

      let dataSql = "";
      if (conn.engine === "mysql") {
        const quotedCols = columns && columns.length > 0 ? columns.map((c) => `\`${c}\``).join(", ") : "*";
        dataSql = `SELECT ${quotedCols} FROM \`${table}\` LIMIT ${pageSize} OFFSET ${start};`;
      } else {
        const quotedCols = columns && columns.length > 0 ? columns.map((c) => `"${c}"`).join(", ") : "*";
        dataSql = `SELECT ${quotedCols} FROM "${s}"."${table}" LIMIT ${pageSize} OFFSET ${start};`;
      }

      try {
        const client = await getClient(conn, "read", "UTC", { signal });
        let dataRows: Record<string, unknown>[];
        try {
          const dataRes = await client.query(dataSql, undefined, { signal });
          dataRows = dataRes.rows;
        } finally {
          client.release();
        }

        if (dataRows.length === 0) {
          return start > 0
            ? `No rows returned from ${s}.${table} at offset ${start} — the offset may be past the end. Try offset 0.`
            : `Table ${s}.${table} is empty (0 rows found).`;
        }
        return `Rows ${start}-${start + dataRows.length - 1} from ${s}.${table}:\n\`\`\`csv\n${safeSerialize(dataRows)}\n\`\`\``;
      } catch (e) {
        return `Failed to preview table data with database error: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  });
}

export function previewDataLabel(input: any): string {
  const conn = getConnection(input.connection);
  const s = input.schema || (conn ? getDriver(conn.engine).defaultSchema(conn) : "public");
  const offset = input.offset ?? 0;
  return offset > 0
    ? `Previewing ${s}.${input.table} (offset ${offset})`
    : `Previewing sample data from ${s}.${input.table}`;
}

export function previewDataSummary(output: unknown): string {
  const text = String(output);
  if (text.includes("is empty")) return "empty table";
  if (text.includes("No rows returned")) return "offset past end";
  if (text.includes("Failed to preview")) return "failed preview";
  const m = text.match(/^Rows (\d+)-(\d+) from/);
  return m ? `previewed ${Number(m[2]) - Number(m[1]) + 1} rows` : "previewed sample rows";
}
