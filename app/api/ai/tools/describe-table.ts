// describe_table tool: full column list (types, pk/fk/enum/nullable) for
// exactly one table — the on-demand "read a file" step. The model must call
// this for every table its SQL references; it's never handed a full schema
// dump up front (see ../agent.ts's buildSkeleton for what it gets instead).
import { tool } from "ai";
import { z } from "zod";
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo } from "@/lib/types";

function findTable(
  catalog: Catalog,
  connection: string,
  schema: string,
  table: string,
): { conn: ConnectionCatalog; table: TableInfo } | null {
  const conn = catalog.connections.find((c) => c.connectionName === connection);
  if (!conn) return null;
  const s = conn.schemas.find((s) => s.name === schema);
  const t = s?.tables.find((t) => t.name === table);
  if (!t) return null;
  return { conn, table: t };
}

function formatColumn(c: ColumnInfo, t: TableInfo): string {
  const bits = [c.name, c.udtName];
  if (t.primaryKey.includes(c.name)) bits.push("pk");
  const fk = t.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === c.name);
  if (fk) bits.push(`fk→${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns[0]}`);
  if (c.enumValues?.length) bits.push(`enum:${c.enumValues.join("|")}`);
  if (!c.nullable) bits.push("nn");
  return bits.join(" ");
}

export function describeTable(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  if (!found) return `No such table: ${connection}.${schema}.${table}`;
  const { table: t } = found;
  const cols = t.columns.map((c) => formatColumn(c, t)).join(", ");
  const comment = t.comment ? ` — ${t.comment}` : "";
  return `${connection}.${schema}.${t.name} (~${t.rowEstimate} rows${t.kind === "view" ? ", view" : ""})${comment}\ncolumns: ${cols}`;
}

export function createDescribeTableTool(catalog: Catalog) {
  return tool({
    description: "Full column list (types, pk/fk/enum/nullable) for exactly one table.",
    inputSchema: z.object({ connection: z.string(), schema: z.string(), table: z.string() }),
    execute: async ({ connection, schema, table }) => describeTable(catalog, connection, schema, table),
  });
}

export function describeTableLabel(input: { connection?: string; schema?: string; table?: string }): string {
  return `Reading ${input?.connection}.${input?.schema}.${input?.table}`;
}
