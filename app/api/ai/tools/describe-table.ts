// describe_table tool: full column list (types, pk/fk/enum/nullable) for one
// or more tables in a single call, so the model can inspect every table it
// needs for a multi-panel dashboard without spending one exploration step
// per table. Whether the model needs this at all depends on how detailed a
// skeleton the scope fit into (../skeleton.ts) — at the "columns" tier the
// same information is already in the system prompt and this tool goes
// unused; at the "tables" tier it's the only way to see a column.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog, TableInfo } from "@/lib/types";
import { getColumnOverrides } from "@/lib/metadata/store";
import { connectionToDbml } from "@/lib/introspect/dbml";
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

// One DBML document per connection, matching the format the system prompt
// primed the model with — mixing notations across a conversation is what makes
// a model start guessing at which column list it is reading.
export function describeTable(catalog: Catalog, tables: TableRef[]): string {
  const byConnection = new Map<string, TableInfo[]>();
  const missing: string[] = [];
  for (const { connection, schema, table } of tables) {
    const found = findTable(catalog, connection, schema, table);
    if (!found) {
      missing.push(`// no such table: ${connection}.${schema}.${table}`);
      continue;
    }
    const list = byConnection.get(connection);
    if (list) list.push(found.table);
    else byConnection.set(connection, [found.table]);
  }

  const blocks = [...byConnection.entries()].map(([connection, found]) => {
    const conn = findTable(catalog, connection, found[0].schema, found[0].name)!.conn;
    return connectionToDbml(conn, found);
  });
  return [...blocks, ...missing].join("\n\n");
}

export function createDescribeTableTool(catalog: Catalog) {
  return tool({
    description:
      "Full DBML definition (columns, types, pk/unique/not-null, indexes, refs) for one or more tables — pass every table you need in one call rather than one at a time.",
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
  const n = (String(output).match(/^Table /gm) ?? []).length;
  return `read ${n} table${n === 1 ? "" : "s"}`;
}
