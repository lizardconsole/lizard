// get_relations tool: real and virtual foreign keys touching one table, in
// either direction — lets the model discover a related table it wasn't told
// about up front (e.g. chasing a virtual FK from orders into a customers
// table in another connection), then describe_table it in turn.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog, ConnectionCatalog, TableInfo } from "@/lib/types";
import { matchesGlob, vfkMatchesSource, vfkSummary } from "@/lib/introspect/virtual-fk";
import { incomingForeignKeys } from "@/lib/introspect/foreign-keys";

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

function connectionNameResolver(catalog: Catalog): (id: string) => string {
  const byId = new Map(catalog.connections.map((c) => [c.connectionId, c.connectionName]));
  return (id) => byId.get(id) ?? id;
}

// Plain text, not structured objects — this goes straight back into the
// model's context (see search-schema.ts's describeTable for the same
// reasoning). Lets the model discover a related table it wasn't told about
// up front — e.g. chasing a virtual FK from orders into a customers table
// in another connection — then describe_table it in turn.
export function getRelations(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  const resolveConnectionName = connectionNameResolver(catalog);
  const hits: string[] = [];
  if (found) {
    for (const fk of found.table.foreignKeys) {
      hits.push(
        `${connection}.${schema}.${table}.${fk.columns.join(",")} → ${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns.join(",")}`,
      );
    }
    // The table's own foreignKeys only cover the outgoing direction — the
    // same incoming-FK scan the browse UI's relationship list uses (see
    // the schema page's Relationships tab) surfaces the other tables that point
    // back at this one.
    const schemaTables = found.conn.schemas.find((s) => s.name === schema)?.tables ?? [];
    for (const { fromTable, fk } of incomingForeignKeys(found.table, schemaTables)) {
      hits.push(
        `${connection}.${schema}.${fromTable}.${fk.columns.join(",")} → ${connection}.${schema}.${table}.${fk.referencedColumns.join(",")}`,
      );
    }
  }
  const connId = found?.conn.connectionId;
  for (const v of catalog.virtualFks) {
    if (connId && vfkMatchesSource(v, connId, schema, table)) {
      hits.push(`${connection}.${schema}.${table} → ${vfkSummary(v, resolveConnectionName)}`);
    } else if (connId && v.toConnection === connId && matchesGlob(v.toTable, table)) {
      hits.push(
        `${resolveConnectionName(v.fromConnection)}.${v.fromSchema}.${v.fromTable} → ${connection}.${schema}.${table} (via ${v.pairs.map((p) => `${p.from}=${p.to}`).join(", ")})`,
      );
    }
  }
  return hits.length ? hits.join("\n") : "no relations found";
}

export function createGetRelationsTool(catalog: Catalog) {
  return tool({
    description: "Real and virtual foreign keys touching one table, in either direction.",
    inputSchema: z.object({ connection: z.string(), schema: z.string(), table: z.string() }),
    execute: async ({ connection, schema, table }) => getRelations(catalog, connection, schema, table),
  });
}

export function getRelationsLabel(input: { connection?: string; schema?: string; table?: string }): string {
  return `Checking relations for ${input?.connection}.${input?.schema}.${input?.table}`;
}

export function getRelationsSummary(output: unknown): string {
  const text = String(output);
  if (text === "no relations found") return text;
  const n = text.split("\n").length;
  return `found ${n} relation${n === 1 ? "" : "s"}`;
}
