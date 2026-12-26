import { tool } from "ai";
import { z } from "zod";
import type { Catalog, VirtualFk } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { matchesGlob, vfkMatchesSource } from "@/lib/introspect/virtual-fk";
import { dbmlRef, schema2prompt, virtualFkRefs } from "@/lib/introspect/dbml";
import { catalogIndex, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionNameResolver, findTable } from "../catalog-text";
import { tableRefSchema, toTableRef, type TableRef } from "./describe-table";
import { qualifiedName } from "@/lib/utils";

function vfkTouchesTable(v: VirtualFk, connId: string, connName: string, schema: string | null, table: string): boolean {
  if (vfkMatchesSource(v, connId, schema, table) || vfkMatchesSource(v, connName, schema, table)) return true;
  if (v.toConnection !== connId && v.toConnection !== connName) return false;
  return matchesGlob(v.toTable, table);
}

function getRelationsForOne(
  catalog: Catalog,
  connection: string,
  schema: string | null,
  table: string,
  resolveConnectionName: (id: string) => string,
): string {
  const found = findTable(catalog, connection, schema, table);
  if (!found) return `// no such table: ${qualifiedName(connection, schema, table)}`;

  const self = found.table;
  const hits: string[] = [];
  for (const fk of self.foreignKeys) {
    hits.push(
      dbmlRef(
        { schema: self.schema, table: self.name, columns: fk.columns },
        { schema: fk.referencedSchema, table: fk.referencedTable, columns: fk.referencedColumns },
      ),
    );
  }

  for (const { fromTable, fk } of incomingFksFor(found.conn, self.schema, self.name)) {
    hits.push(
      dbmlRef(
        { schema: self.schema, table: fromTable, columns: fk.columns },
        { schema: self.schema, table: self.name, columns: fk.referencedColumns },
      ),
    );
  }

  const connId = found.conn.connectionId;
  const connName = found.conn.connectionName;
  const index = catalogIndex(catalog);
  for (const v of index.vfksByConnection.get(connId) ?? []) {
    if (!vfkTouchesTable(v, connId, connName, self.schema, self.name)) continue;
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
        `// relations for ${qualifiedName(connection, schema, table)}\n${getRelationsForOne(catalog, connection, schema, table, resolveConnectionName)}`,
    )
    .join("\n\n");
}

export function createGetRelationsTool(catalog: Catalog | OnDemandCatalog) {
  return tool({
    description:
      "Real and virtual foreign keys touching one or more tables, in either direction — pass every table you need in one call rather than one at a time.",
    inputSchema: z.object({
      tables: z.array(tableRefSchema).min(1),
    }),
    execute: async ({ tables }) => getRelations("catalog" in catalog ? catalog.catalog : catalog, tables.map(toTableRef)),
    toModelOutput: ({ output }) => ({ type: "text", value: schema2prompt(output) }),
  });
}

interface GetRelationsLabelInput {
  tables?: TableRef[];
}

export function getRelationsLabel(input: GetRelationsLabelInput): string {
  const names = (input?.tables ?? []).map((t) => qualifiedName(t.connection, t.schema, t.table));
  return `Checking relations for ${names.join(", ")}`;
}

export function getRelationsSummary(output: unknown): string {
  const n = (String(output).match(/^Ref: /gm) ?? []).length;
  return n === 0 ? "no relations found" : `found ${n} relation${n === 1 ? "" : "s"}`;
}
