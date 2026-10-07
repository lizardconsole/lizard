import { tool } from "ai";
import { z } from "zod";
import type { Catalog, TableInfo } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { connectionToDbml } from "@/lib/introspect/dbml";
import { findTable } from "../catalog-text";

export interface TableRef {
  connection: string;
  schema: string;
  table: string;
}

interface ResolvedTable {
  connection: string;
  table: TableInfo;
}

export function describeTable(catalog: Catalog, tables: TableRef[]): string {
  const missing: string[] = [];
  const resolved: ResolvedTable[] = [];
  for (const { connection, schema, table } of tables) {
    const found = findTable(catalog, connection, schema, table);
    if (found) resolved.push({ connection, table: found.table });
    else missing.push(`// no such table: ${connection}.${schema}.${table}`);
  }

  const blocks = Map.groupBy(resolved, (r) => r.connection)
    .entries()
    .flatMap(([connection, group]) => {
      const found = group.map((r) => r.table);
      const head = found[0];
      const conn = head ? findTable(catalog, connection, head.schema, head.name)?.conn : undefined;
      return conn ? [connectionToDbml(conn, found)] : [];
    })
    .toArray();
  return [...blocks, ...missing].join("\n\n");
}

export type OverviewCovers = (ref: TableRef) => boolean;

export function createDescribeTableTool(catalog: Catalog | OnDemandCatalog, covers?: OverviewCovers) {
  return tool({
    description:
      "Full DBML definition (columns, types, pk/unique/not-null, indexes, refs) for one or more tables — pass every table you need in one call rather than one at a time.",
    inputSchema: z.object({
      tables: z.array(z.object({ connection: z.string(), schema: z.string(), table: z.string() })).min(1),
    }),
    execute: async ({ tables }) => {
      const pointers: string[] = [];
      const needed: TableRef[] = [];
      for (const ref of tables) {
        if (covers?.(ref)) {
          pointers.push(
            `// ${ref.connection}.${ref.schema}.${ref.table} — definition already shown in full in the schema above; it lists columns and types only, so use preview_data for actual stored values`,
          );
        } else {
          needed.push(ref);
        }
      }
      if (needed.length === 0) return pointers.join("\n");
      const body = "describeTable" in catalog ? await catalog.describeTable(needed) : describeTable(catalog, needed);
      return pointers.length ? `${body}\n\n${pointers.join("\n")}` : body;
    },
  });
}

interface DescribeTableLabelInput {
  tables?: TableRef[];
}

export function describeTableLabel(input: DescribeTableLabelInput): string {
  const names = (input?.tables ?? []).map((t) => `${t.connection}.${t.schema}.${t.table}`);
  return `Reading ${names.join(", ")}`;
}

export function describeTableSummary(output: unknown): string {
  const n = (String(output).match(/^Table /gm) ?? []).length;
  return `read ${n} table${n === 1 ? "" : "s"}`;
}
