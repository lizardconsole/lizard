import assert from "node:assert";
import Papa from "papaparse";
import { tool } from "ai";
import { z } from "zod";
import { getClient } from "@/app/api/database";
import { getDriver } from "@/app/api/database/registry";
import { getConnection } from "@/lib/metadata/store";
import type { Catalog } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { normalizeCellValue } from "@/lib/csv-value";
import { resolveScopedConnection, resolveScopedTable, resolveScopedColumns } from "./scoped-connection";
import { quoteTableIdent, runReadOnlyQuery } from "./safe-query";
import { cached, hashKey } from "@/lib/cache";
import { AI_TOOL_CACHE_TTL_SECONDS } from "./tool-cache";
import { previewDocuments, topFieldValues, TOP_VALUES_SAMPLE } from "@/app/api/database/mongo/field-tree";
import { shellLiteral } from "@/lib/mongo";
import { isMongoScope } from "../mongo";

const DEFAULT_PAGE_SIZE = 5;
const MAX_PAGE_SIZE = 20;

function safeSerialize(rows: Record<string, unknown>[]): string {
  const fields = Object.keys(rows[0] ?? {});
  const data = rows.map((row) => fields.map((f) => normalizeCellValue(row[f])));
  return Papa.unparse({ fields, data });
}

export function createPreviewDataTool(catalog: Catalog | OnDemandCatalog) {
  return tool({
    description: `Sample rows of a table/collection (limit/offset, up to ${MAX_PAGE_SIZE}/page) on any engine — check column formats/values. On a MongoDB collection, one column (dotted path, items[].field) with no offset returns its most common stored values instead.`,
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
        conn = await resolveScopedConnection(catalog, connection);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }

      const native = conn.engine === "mongo" && isMongoScope(catalog);
      const s = schema || getDriver(conn.engine).defaultSchema(conn);
      const pageSize = limit ?? DEFAULT_PAGE_SIZE;
      const start = offset ?? 0;

      try {
        const found = await resolveScopedTable(catalog, connection, s, table);
        if (columns && columns.length > 0 && !native) resolveScopedColumns(found, columns);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }

      if (native) {
        const mongoConn = conn;
        const [onlyColumn, ...otherColumns] = columns ?? [];
        try {
          if (onlyColumn && otherColumns.length === 0 && start === 0) {
            return await cached(
              ["ai-preview-data", "top-values", hashKey(conn.id, s, table, onlyColumn)],
              async () => {
                const values = await topFieldValues(mongoConn, table, onlyColumn, { signal });
                if (values.length === 0) return `No values for ${onlyColumn} in ${TOP_VALUES_SAMPLE} sampled documents of ${table}.`;
                const lines = values.map(({ value, count }) => `${shellLiteral(value)} ×${count}`);
                return `Most common stored values of ${onlyColumn} in ${TOP_VALUES_SAMPLE} sampled documents of ${s}.${table}:\n${lines.join("\n")}`;
              },
              { ttl: AI_TOOL_CACHE_TTL_SECONDS },
            );
          }
          return await cached(
            ["ai-preview-data", "native", hashKey(conn.id, s, table, columns ?? null, pageSize, start)],
            async () => {
              const docs = await previewDocuments(mongoConn, table, { columns, limit: pageSize, skip: start, signal });
              if (docs.length === 0) {
                return start > 0
                  ? `No documents returned from ${table} at offset ${start} — the offset may be past the end. Try offset 0.`
                  : `Collection ${table} is empty (0 documents found).`;
              }
              return `Rows ${start}-${start + docs.length - 1} from ${s}.${table} (one document per line, in shell syntax):\n${docs.map(shellLiteral).join("\n")}`;
            },
            { ttl: AI_TOOL_CACHE_TTL_SECONDS },
          );
        } catch (e) {
          return `Failed to preview collection data with database error: ${e instanceof Error ? e.message : String(e)}`;
        }
      }

      const quotedCols = columns && columns.length > 0 ? columns.map((c) => quoteTableIdent(conn.engine, c)).join(", ") : "*";
      const qualifiedTable =
        conn.engine === "mysql"
          ? quoteTableIdent(conn.engine, table)
          : `${quoteTableIdent(conn.engine, s)}.${quoteTableIdent(conn.engine, table)}`;
      const dataSql = `SELECT ${quotedCols} FROM ${qualifiedTable} LIMIT ${pageSize} OFFSET ${start}`;

      try {
        return await cached(
          ["ai-preview-data", hashKey(conn.id, s, table, columns ?? null, pageSize, start)],
          async () => {
            const client = await getClient(conn, "read", "UTC", { signal });
            let dataRows: Record<string, unknown>[];
            try {
              const dataRes = await runReadOnlyQuery(client, conn.engine, dataSql, signal);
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
          },
          { ttl: AI_TOOL_CACHE_TTL_SECONDS },
        );
      } catch (e) {
        return `Failed to preview table data with database error: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  });
}

export async function previewDataLabel(input: any): Promise<string> {
  const conn = await getConnection(input.connection);
  const s = input.schema || (conn ? getDriver(conn.engine).defaultSchema(conn) : "public");
  const offset = input.offset ?? 0;
  return offset > 0 ? `Previewing ${s}.${input.table} (offset ${offset})` : `Previewing sample data from ${s}.${input.table}`;
}

export function previewDataSummary(output: unknown): string {
  const text = String(output);
  if (text.includes("is empty")) return "empty table";
  if (text.includes("No rows returned")) return "offset past end";
  if (text.includes("Failed to preview")) return "failed preview";
  if (text.startsWith("Most common stored values")) return "listed common values";
  const m = text.match(/^Rows (\d+)-(\d+) from/);
  return m ? `previewed ${Number(m[2]) - Number(m[1]) + 1} rows` : "previewed sample rows";
}
