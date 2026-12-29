import { tool } from "ai";
import { z } from "zod";
import type { Catalog, SchemaTable } from "@/lib/types";
import { optional } from "@/lib/zod";
import { qualifiedName } from "@/lib/utils";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { connectionToDBML, isMultiConnectionDBML, schema2prompt } from "@/lib/introspect/dbml";
import { hashKey } from "@tanstack/react-query";
import { cached } from "@/lib/cache";
import { sha256 } from "@/lib/hash";
import {
  collectionFieldTable,
  FIELD_TREE_DEFAULT_DEPTH,
  FIELD_TREE_MAX_DEPTH,
  sampleCollection,
} from "@/app/api/database/mongo/field-tree";
import { findTable } from "../catalog-text";
import { isMongoScope } from "../mongo";
import { resolveScopedConnection, resolveScopedTable } from "./scoped-connection";
import { AI_TOOL_CACHE_TTL } from "./tool-cache";

export interface TableRef {
  connection: string;
  schema: string | null;
  table: string;
}

interface ResolvedTable {
  connection: string;
  table: SchemaTable;
}

export function describeTable(catalog: Catalog, tables: TableRef[]): string {
  const missing: string[] = [];
  const resolved: ResolvedTable[] = [];
  for (const { connection, schema, table } of tables) {
    const found = findTable(catalog, connection, schema, table);
    if (found) resolved.push({ connection, table: found.table });
    else missing.push(`// no such table: ${qualifiedName(connection, schema, table)}`);
  }

  const blocks = Map.groupBy(resolved, (r) => r.connection)
    .entries()
    .flatMap(([connection, group]) => {
      const found = group.map((r) => r.table);
      const head = found[0];
      const conn = head ? findTable(catalog, connection, head.schema, head.name)?.conn : undefined;
      return conn ? [connectionToDBML(conn, { tables: found, qualified: isMultiConnectionDBML(catalog) })] : [];
    })
    .toArray();
  return [...blocks, ...missing].join("\n\n");
}

export type OverviewCovers = (ref: TableRef) => boolean;

export const tableRefSchema = z.object({ connection: z.string(), schema: optional(z.string()), table: z.string() });

export function toTableRef(input: z.infer<typeof tableRefSchema>): TableRef {
  return { ...input, schema: input.schema ?? null };
}

const SQL_DESCRIPTION =
  "Full DBML definition (columns, types, pk/unique/not-null, indexes, refs) for one or more tables — pass every table you need in one call rather than one at a time.";

const MONGO_DESCRIPTION = `DBML definition of one or more MongoDB collections including their NESTED fields (dotted paths, array elements as items[].field), sampled from real documents — the schema above lists top-level fields only. depth = levels of nested objects/arrays to expand (default ${FIELD_TREE_DEFAULT_DEPTH}, max ${FIELD_TREE_MAX_DEPTH}); raise it only where a note says more fields are below. Pass every collection you need in one call.`;

function coveredPointer(ref: TableRef): string {
  return `// ${qualifiedName(ref.connection, ref.schema, ref.table)} — definition already shown in full in the schema above; it lists columns and types only, so use preview_data for actual stored values`;
}

async function describeSql(catalog: Catalog | OnDemandCatalog, refs: TableRef[], covers: OverviewCovers | undefined): Promise<string> {
  const pointers: string[] = [];
  const needed: TableRef[] = [];
  for (const ref of refs) {
    if (covers?.(ref)) pointers.push(coveredPointer(ref));
    else needed.push(ref);
  }
  if (needed.length === 0) return pointers.join("\n");
  const body = "describeTable" in catalog ? await catalog.describeTable(needed) : describeTable(catalog, needed);
  return pointers.length ? `${body}\n\n${pointers.join("\n")}` : body;
}

async function describeCollection(catalog: Catalog | OnDemandCatalog, ref: TableRef, depth: number): Promise<string> {
  const [conn, found] = await Promise.all([
    resolveScopedConnection(catalog, ref.connection),
    resolveScopedTable(catalog, ref.connection, ref.schema, ref.table),
  ]);
  const descriptions = [found.table.comment, ...found.table.columns.map((c) => c.comment)];
  return cached(
    ["ai-describe-collection", conn.id, ref.schema, ref.table, depth, sha256(hashKey(descriptions))],
    async () =>
      connectionToDBML(found.conn, { tables: [collectionFieldTable(found.table, await sampleCollection(conn, ref.table), depth)] }),
    { ttl: AI_TOOL_CACHE_TTL },
  );
}

async function describeCollections(catalog: Catalog | OnDemandCatalog, refs: TableRef[], depth: number): Promise<string> {
  const blocks = await Promise.all(
    refs.map((ref) =>
      describeCollection(catalog, ref, depth).catch(
        (e) => `// ${ref.connection}.${ref.table}: ${e instanceof Error ? e.message : String(e)}`,
      ),
    ),
  );
  return blocks.join("\n\n");
}

export function createDescribeTableTool(catalog: Catalog | OnDemandCatalog, covers?: OverviewCovers) {
  if (!isMongoScope(catalog)) {
    return tool({
      description: SQL_DESCRIPTION,
      inputSchema: z.object({ tables: z.array(tableRefSchema).min(1) }),
      execute: ({ tables }) => describeSql(catalog, tables.map(toTableRef), covers),
      toModelOutput: ({ output }) => ({ type: "text", value: schema2prompt(output) }),
    });
  }
  return tool({
    description: MONGO_DESCRIPTION,
    inputSchema: z.object({
      tables: z.array(tableRefSchema).min(1),
      depth: z.number().int().min(1).max(FIELD_TREE_MAX_DEPTH).optional(),
    }),
    execute: ({ tables, depth }) => describeCollections(catalog, tables.map(toTableRef), depth ?? FIELD_TREE_DEFAULT_DEPTH),
    toModelOutput: ({ output }) => ({ type: "text", value: schema2prompt(output) }),
  });
}

interface DescribeTableLabelInput {
  tables?: TableRef[];
}

export function describeTableLabel(input: DescribeTableLabelInput): string {
  const names = (input?.tables ?? []).map((t) => qualifiedName(t.connection, t.schema, t.table));
  return `Reading ${names.join(", ")}`;
}

export function describeTableSummary(output: unknown): string {
  const n = (String(output).match(/^Table /gm) ?? []).length;
  return `read ${n} table${n === 1 ? "" : "s"}`;
}
