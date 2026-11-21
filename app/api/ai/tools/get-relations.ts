import { tool } from "ai";
import { z } from "zod";
import type { Catalog, VirtualFk } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { matchesGlob, vfkMatchesSource } from "@/lib/introspect/virtual-fk";
import { schema2prompt, virtualFkRefs } from "@/lib/introspect/dbml";
import { catalogIndex, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionNameResolver, findTable } from "../catalog-text";
import type { TableRef } from "./describe-table";

function formatFieldRef(schema: string, table: string, columns: string[]): string {
  const fields = columns.length === 1 ? `"${columns[0]}"` : `(${columns.map((c) => `"${c}"`).join(", ")})`;
  return `"${schema}"."${table}".${fields}`;
}

function ref(fromSchema: string, fromTable: string, fromColumns: string[], toSchema: string, toTable: string, toColumns: string[]): string {
  return `Ref: ${formatFieldRef(fromSchema, fromTable, fromColumns)} > ${formatFieldRef(toSchema, toTable, toColumns)}`;
}

function vfkTouchesTable(v: VirtualFk, connId: string, connName: string, schema: string, table: string): boolean {
  if (vfkMatchesSource(v, connId, schema, table) || vfkMatchesSource(v, connName, schema, table)) return true;
  if (v.toConnection !== connId && v.toConnection !== connName) return false;
  return matchesGlob(v.toTable, table);
}

function getRelationsForOne(
  catalog: Catalog,
  connection: string,
  schema: string,
  table: string,
  resolveConnectionName: (id: string) => string,
): string {
  const found = findTable(catalog, connection, schema, table);
  if (!found) return `// no such table: ${connection}.${schema}.${table}`;

  const hits: string[] = [];
  for (const fk of found.table.foreignKeys) {
    hits.push(ref(schema, table, fk.columns, fk.referencedSchema, fk.referencedTable, fk.referencedColumns));
  }

  for (const { fromTable, fk } of incomingFksFor(found.conn, schema, table)) {
    hits.push(ref(schema, fromTable, fk.columns, schema, table, fk.referencedColumns));
  }

  const connId = found.conn.connectionId;
  const connName = found.conn.connectionName;
  const index = catalogIndex(catalog);
  for (const v of index.vfksByConnection.get(connId) ?? []) {
    if (!vfkTouchesTable(v, connId, connName, schema, table)) continue;
    const line = virtualFkRefs([v], { resolveConnectionName, inScope: (name: string) => index.byName.has(name) });
    if (line) hits.push(line);
  }
  return hits.length ? hits.join("\n") : "// no relations found";
}

export async function getRelations(catalog: Catalog, tables: TableRef[]): Promise<string> {
  const resolveConnectionName = await connectionNameResolver(catalog);
  return tables
    .map(
      ({ connection, schema, table }) =>
        `// relations for ${connection}.${schema}.${table}\n${getRelationsForOne(catalog, connection, schema, table, resolveConnectionName)}`,
    )
    .join("\n\n");
}

export function createGetRelationsTool(catalog: Catalog | OnDemandCatalog) {
  return tool({
    description:
      "Real and virtual foreign keys touching one or more tables, in either direction — pass every table you need in one call rather than one at a time.",
    inputSchema: z.object({
      tables: z.array(z.object({ connection: z.string(), schema: z.string(), table: z.string() })).min(1),
    }),
    execute: async ({ tables }) => getRelations("catalog" in catalog ? catalog.catalog : catalog, tables),
    toModelOutput: ({ output }) => ({ type: "text", value: schema2prompt(output) }),
  });
}

interface GetRelationsLabelInput {
  tables?: TableRef[];
}

export function getRelationsLabel(input: GetRelationsLabelInput): string {
  const names = (input?.tables ?? []).map((t) => `${t.connection}.${t.schema}.${t.table}`);
  return `Checking relations for ${names.join(", ")}`;
}

export function getRelationsSummary(output: unknown): string {
  const n = (String(output).match(/^Ref: /gm) ?? []).length;
  return n === 0 ? "no relations found" : `found ${n} relation${n === 1 ? "" : "s"}`;
}
