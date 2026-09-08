import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { getConnection } from "@/lib/metadata/store";
import { matchesGlob, vfkMatchesSource } from "@/lib/introspect/virtual-fk";
import { virtualFksToDbml } from "@/lib/introspect/dbml";
import { catalogIndex, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionNameResolver, findTable } from "../catalog-text";
import type { TableRef } from "./describe-table";

function formatFieldRef(schema: string, table: string, columns: string[]): string {
  const fields = columns.length === 1 ? `"${columns[0]}"` : `(${columns.map((c) => `"${c}"`).join(", ")})`;
  return `"${schema}"."${table}".${fields}`;
}

function ref(
  fromSchema: string,
  fromTable: string,
  fromColumns: string[],
  toSchema: string,
  toTable: string,
  toColumns: string[],
): string {
  return `Ref: ${formatFieldRef(fromSchema, fromTable, fromColumns)} > ${formatFieldRef(toSchema, toTable, toColumns)}`;
}

function getRelationsForOne(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  const resolveConnectionName = connectionNameResolver(catalog);
  const hits: string[] = [];
  if (found) {
    for (const fk of found.table.foreignKeys) {
      hits.push(
        ref(
          schema,
          table,
          fk.columns,
          fk.referencedSchema,
          fk.referencedTable,
          fk.referencedColumns,
        ),
      );
    }

    for (const { fromTable, fk } of incomingFksFor(found.conn, schema, table)) {
      hits.push(ref(schema, fromTable, fk.columns, schema, table, fk.referencedColumns));
    }
  }
  const conn = getConnection(connection);
  const connId = found?.conn.connectionId ?? conn?.id;
  if (connId) {
    // Only the virtual FKs touching this connection, not the fleet's whole
    // list. Schema/table are globs, so those still have to be matched one by
    // one — but against a handful of candidates instead of all of them.
    for (const v of catalogIndex(catalog).vfksByConnection.get(connId) ?? []) {
      const virtualFks = [];
      if (vfkMatchesSource(v, connId, schema, table) || (conn && vfkMatchesSource(v, conn.name, schema, table))) virtualFks.push(v);
      else if ((v.toConnection === connId || (conn && (v.toConnection === conn.id || v.toConnection === conn.name))) && matchesGlob(v.toTable, table)) virtualFks.push(v);
      if (virtualFks.length === 0) continue;
      hits.push(
        virtualFksToDbml(virtualFks, {
          resolveConnectionName,
          inScope: () => true,
        }),
      );
    }
  }
  return hits.length ? hits.join("\n") : "// no relations found";
}

export function getRelations(catalog: Catalog, tables: TableRef[]): string {
  return tables
    .map(
      ({ connection, schema, table }) =>
        `// relations for ${connection}.${schema}.${table}\n${getRelationsForOne(catalog, connection, schema, table)}`,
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
  const n = (String(output).match(/^Ref: /gm) ?? []).length;
  return n === 0 ? "no relations found" : `found ${n} relation${n === 1 ? "" : "s"}`;
}
