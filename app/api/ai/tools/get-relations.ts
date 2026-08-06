// get_relations tool: real and virtual foreign keys touching one table, in
// either direction — lets the model discover a related table it wasn't told
// about up front (e.g. chasing a virtual FK from orders into a customers
// table in another connection), then describe_table it in turn.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { matchesGlob, vfkMatchesSource, vfkSummary } from "@/lib/introspect/virtual-fk";
import { catalogIndex, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionNameResolver, findTable } from "../catalog-text";

// Plain text, not structured objects — this goes straight back into the
// model's context (see ../catalog-text.ts for the same reasoning). Lets the
// model discover a related table it wasn't told about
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
    // The table's own foreignKeys only cover the outgoing direction; the
    // other tables that point back at this one come from a prebuilt reverse
    // index (lib/introspect/catalog-index.ts) rather than the scan over every
    // sibling table's every FK this used to do on each call.
    for (const { fromTable, fk } of incomingFksFor(found.conn, schema, table)) {
      hits.push(
        `${connection}.${schema}.${fromTable}.${fk.columns.join(",")} → ${connection}.${schema}.${table}.${fk.referencedColumns.join(",")}`,
      );
    }
  }
  const connId = found?.conn.connectionId;
  if (connId) {
    // Only the virtual FKs touching this connection, not the fleet's whole
    // list. Schema/table are globs, so those still have to be matched one by
    // one — but against a handful of candidates instead of all of them.
    for (const v of catalogIndex(catalog).vfksByConnection.get(connId) ?? []) {
      if (vfkMatchesSource(v, connId, schema, table)) {
        hits.push(`${connection}.${schema}.${table} → ${vfkSummary(v, resolveConnectionName)}`);
      } else if (v.toConnection === connId && matchesGlob(v.toTable, table)) {
        hits.push(
          `${resolveConnectionName(v.fromConnection)}.${v.fromSchema}.${v.fromTable} → ${connection}.${schema}.${table} (via ${v.pairs.map((p) => `${p.from}=${p.to}`).join(", ")})`,
        );
      }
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
