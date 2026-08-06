// describe_table tool: full column list (types, pk/fk/enum/nullable) for
// exactly one table. Whether the model needs this at all depends on how
// detailed a skeleton the scope fit into (../skeleton.ts) — at the "columns"
// tier the same information is already in the system prompt and this tool
// goes unused; at the "tables" tier it's the only way to see a column.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { getColumnOverrides } from "@/lib/metadata/store";
import { findTable, formatColumn, tableHeader } from "../catalog-text";

export function describeTable(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  if (!found) return `No such table: ${connection}.${schema}.${table}`;
  const { table: t } = found;
  // Widget overrides are worth the metadata lookup here (one table) but not
  // in the skeleton, where it'd be a read per table for something that
  // steers rendering rather than SQL.
  const widgets = new Map(getColumnOverrides(found.conn.connectionId, schema, table).map((o) => [o.column, o.widget]));
  const cols = t.columns.map((c) => formatColumn(c, t, widgets.get(c.name))).join(", ");
  return `${tableHeader(t, `${connection}.`)}\ncolumns: ${cols}`;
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
