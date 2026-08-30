// describe_table tool: full column list (types, pk/fk/enum/nullable) for one
// or more tables in a single call, so the model can inspect every table it
// needs for a multi-panel dashboard without spending one exploration step
// per table. Whether the model needs this at all depends on how detailed a
// skeleton the scope fit into (../skeleton.ts) — at the "columns" tier the
// same information is already in the system prompt and this tool goes
// unused; at the "tables" tier it's the only way to see a column.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { getColumnOverrides } from "@/lib/metadata/store";
import { findTable, formatColumn, tableHeader } from "../catalog-text";

export interface TableRef {
  connection: string;
  schema: string;
  table: string;
}

export function describeOneTable(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  if (!found) return `No such table: ${connection}.${schema}.${table}`;
  const { table: t } = found;
  const widgets = new Map(getColumnOverrides(found.conn.connectionId, schema, table).map((o) => [o.column, o.widget]));
  const cols = t.columns.map((c) => formatColumn(c, t, widgets.get(c.name))).join(", ");
  return `${tableHeader(t, `${connection}.`)}\ncolumns: ${cols}`;
}

export function describeTable(catalog: Catalog, tables: TableRef[]): string {
  return tables
    .map(({ connection, schema, table }) => describeOneTable(catalog, connection, schema, table))
    .join("\n\n");
}

export function createDescribeTableTool(catalog: Catalog) {
  return tool({
    description:
      "Full column list (types, pk/fk/enum/nullable) for one or more tables — pass every table you need in one call rather than one at a time.",
    inputSchema: z.object({
      tables: z.array(z.object({ connection: z.string(), schema: z.string(), table: z.string() })).min(1),
    }),
    execute: async ({ tables }) => describeTable(catalog, tables),
  });
}

export function describeTableLabel(input: { tables?: TableRef[] }): string {
  const names = (input?.tables ?? []).map((t) => `${t.connection}.${t.schema}.${t.table}`);
  return `Reading ${names.join(", ")}`;
}

export function describeTableSummary(output: unknown): string {
  const n = String(output).split("\n\n").filter(Boolean).length;
  return `read ${n} table${n === 1 ? "" : "s"}`;
}
