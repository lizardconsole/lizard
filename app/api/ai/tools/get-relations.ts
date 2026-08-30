import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { matchesGlob, vfkMatchesSource, vfkSummary } from "@/lib/introspect/virtual-fk";
import { catalogIndex, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionNameResolver, findTable } from "../catalog-text";
import type { TableRef } from "./describe-table";

function getRelationsForOne(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  const resolveConnectionName = connectionNameResolver(catalog);
  const hits: string[] = [];
  if (found) {
    for (const fk of found.table.foreignKeys) {
      hits.push(
        `${connection}.${schema}.${table}.${fk.columns.join(",")} → ${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns.join(",")}`,
      );
    }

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

export function getRelations(catalog: Catalog, tables: TableRef[]): string {
  return tables
    .map(
      ({ connection, schema, table }) =>
        `${connection}.${schema}.${table}:\n${getRelationsForOne(catalog, connection, schema, table)}`,
    )
    .join("\n\n");
}

export function createGetRelationsTool(catalog: Catalog) {
  return tool({
    description:
      "Real and virtual foreign keys touching one or more tables, in either direction — pass every table you need in one call rather than one at a time.",
    inputSchema: z.object({
      tables: z.array(z.object({ connection: z.string(), schema: z.string(), table: z.string() })).min(1),
    }),
    execute: async ({ tables }) => getRelations(catalog, tables),
  });
}

export function getRelationsLabel(input: { tables?: TableRef[] }): string {
  const names = (input?.tables ?? []).map((t) => `${t.connection}.${t.schema}.${t.table}`);
  return `Checking relations for ${names.join(", ")}`;
}

export function getRelationsSummary(output: unknown): string {
  const n = (String(output).match(/→/g) ?? []).length;
  return n === 0 ? "no relations found" : `found ${n} relation${n === 1 ? "" : "s"}`;
}
