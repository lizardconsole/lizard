import { tool } from "ai";
import { z } from "zod";
import { Searcher } from "fast-fuzzy";
import type { Catalog, ColumnOverride, ConnectionCatalog, SchemaTable, TableOverride, VirtualFk } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { scopedTables, connectionNameResolver, type FoundTable } from "../catalog-text";
import { getConnection, listColumnOverridesForConnection, listTableOverridesForConnection } from "@/lib/metadata/store";
import { findTableIn, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionToDBML, schema2prompt, estimateDBMLChars, virtualFkRefs, isMultiConnectionDBML } from "@/lib/introspect/dbml";
import { qualifiedName } from "@/lib/utils";
import { vfkMatchesSource, matchesGlob, resolveToSchema, isPattern } from "@/lib/introspect/virtual-fk";
import { LLM_SEARCH_DBML_CHAR_BUDGET, MONGO_COLLECTION_INTROSPECT_CONCURRENCY } from "@/config";
import { mapWithConcurrency } from "@/lib/concurrency";
import { cached, hashKey } from "@/lib/cache";
import { collectionFieldColumns, FIELD_TREE_DEFAULT_DEPTH, sampleCollection } from "@/app/api/database/mongo/field-tree";
import { AI_TOOL_CACHE_TTL_SECONDS } from "./tool-cache";

const SEARCH_MIN_SCORE = 0.65;
const RELATION_CONTEXT_NOTE = "included for relation context — not a search match";
const KEY_SEPARATOR = "\u0000";

interface TableEntry {
  key: string;
  label: string;
}

interface ColumnEntry {
  key: string;
  name: string;
}

export interface SearchTableOrColumnResult {
  format: "dbml" | "text";
  text: string;
}

interface ConnectionGroup {
  conn: ConnectionCatalog;
  tables: SchemaTable[];
  seen: Set<string>;
  notes: Map<string, string>;
  columnNotes: Map<string, string>;
}

interface Metadata {
  tableOverrides: Map<string, TableOverride[]>;
  columnOverrides: Map<string, ColumnOverride[]>;
  resolveConnectionName: (id: string) => string;
}

async function loadMetadata(catalog: Catalog, connectionIds: string[]): Promise<Metadata> {
  const ids = [...new Set(connectionIds)];
  const [tableOverrides, columnOverrides, resolveConnectionName] = await Promise.all([
    Promise.all(ids.map(async (id) => [id, await listTableOverridesForConnection(id)] as const)),
    Promise.all(ids.map(async (id) => [id, await listColumnOverridesForConnection(id)] as const)),
    connectionNameResolver(catalog),
  ]);
  return { tableOverrides: new Map(tableOverrides), columnOverrides: new Map(columnOverrides), resolveConnectionName };
}

function tableOverrideFor(meta: Metadata, connectionId: string, schema: string | null, table: string): TableOverride | undefined {
  return meta.tableOverrides.get(connectionId)?.find((o) => o.schema === schema && o.table === table);
}

function columnOverridesFor(meta: Metadata, connectionId: string, schema: string | null, table: string): ColumnOverride[] {
  return (meta.columnOverrides.get(connectionId) ?? []).filter((o) => o.schema === schema && o.table === table);
}

interface BuildDBMLResultOptions {
  matchedKeys: string[];
  matchedColumnsByTable: Map<string, Set<string>>;
  bestScore: Map<string, number>;
  tableByKey: Map<string, FoundTable>;
  charBudget: number;
}

function buildDBMLResult(
  catalog: Catalog,
  meta: Metadata,
  { matchedKeys, matchedColumnsByTable, bestScore, tableByKey, charBudget }: BuildDBMLResultOptions,
): string | null {
  const groups = new Map<string, ConnectionGroup>();

  const groupFor = (conn: ConnectionCatalog): ConnectionGroup => {
    const existing = groups.get(conn.connectionName);
    if (existing) return existing;
    const created: ConnectionGroup = { conn, tables: [], seen: new Set(), notes: new Map(), columnNotes: new Map() };
    groups.set(conn.connectionName, created);
    return created;
  };

  const addTable = (conn: ConnectionCatalog, table: SchemaTable, note: string) => {
    const group = groupFor(conn);
    const key = qualifiedName(table.schema, table.name);
    if (group.seen.has(key)) return;
    group.seen.add(key);
    group.tables.push(table);

    const tableLabel = tableOverrideFor(meta, conn.connectionId, table.schema, table.name)?.label;
    group.notes.set(key, tableLabel ? `${note} — label: "${tableLabel}"` : note);

    for (const override of columnOverridesFor(meta, conn.connectionId, table.schema, table.name)) {
      if (override.label) group.columnNotes.set(`${key}.${override.column}`, `label: "${override.label}"`);
    }
  };

  for (const key of matchedKeys) {
    const { conn, table } = tableByKey.get(key)!;
    const colNames = [...matchedColumnsByTable.get(key)!];
    const score = bestScore.get(key)!.toFixed(2);
    const note = colNames.length
      ? `search match ${score} — matched via column${colNames.length > 1 ? "s" : ""} ${colNames.map((c) => `"${c}"`).join(", ")}`
      : `search match ${score} — matched by table name, comment, or tag`;
    addTable(conn, table, note);
  }

  for (const key of matchedKeys) {
    const { conn, table } = tableByKey.get(key)!;
    for (const fk of table.foreignKeys) {
      const target = findTableIn(conn, fk.referencedSchema, fk.referencedTable);
      if (target) addTable(conn, target, RELATION_CONTEXT_NOTE);
    }
    for (const { fromTable } of incomingFksFor(conn, table.schema, table.name)) {
      const source = findTableIn(conn, table.schema, fromTable);
      if (source) addTable(conn, source, RELATION_CONTEXT_NOTE);
    }
  }

  const connectionsById = new Map(catalog.connections.map((c) => [c.connectionId, c]));
  const loaded = new Set(catalog.connections.map((c) => c.connectionName));
  const { resolveConnectionName } = meta;
  const touched = new Map<string, VirtualFk>();

  function relate(vfk: VirtualFk, otherConn: ConnectionCatalog | undefined, other: SchemaTable | undefined): void {
    if (!otherConn) return;
    touched.set(vfk.id, vfk);
    if (other) addTable(otherConn, other, RELATION_CONTEXT_NOTE);
  }

  for (const key of matchedKeys) {
    const { conn, table } = tableByKey.get(key)!;

    for (const vfk of catalog.virtualFks) {
      if (!vfkMatchesSource(vfk, conn.connectionId, table.schema, table.name)) continue;
      const targetConn = connectionsById.get(vfk.toConnection);
      const target =
        targetConn && !isPattern(vfk.toTable) ? findTableIn(targetConn, resolveToSchema(vfk, table.schema), vfk.toTable) : undefined;
      relate(vfk, targetConn, target ?? undefined);
    }

    for (const vfk of catalog.virtualFks) {
      if (vfk.toConnection !== conn.connectionId || !matchesGlob(vfk.toTable, table.name)) continue;
      const sourceConn = connectionsById.get(vfk.fromConnection);
      const source = sourceConn && !isPattern(vfk.fromTable) ? findTableIn(sourceConn, vfk.fromSchema, vfk.fromTable) : undefined;
      relate(vfk, sourceConn, source ?? undefined);
    }
  }
  const qualified = isMultiConnectionDBML(catalog);
  const refs = virtualFkRefs([...touched.values()], { resolveConnectionName, inScope: (name: string) => loaded.has(name), qualified });

  let totalChars = 0;
  for (const group of groups.values()) {
    totalChars += estimateDBMLChars(group.tables);
    if (totalChars > charBudget) return null;
  }

  const text = [
    ...[...groups.values()].map((group) =>
      connectionToDBML(group.conn, { tables: group.tables, tableNotes: group.notes, columnNotes: group.columnNotes, qualified }),
    ),
    ...(refs ? [refs] : []),
  ].join("\n\n");
  return schema2prompt(text).length > charBudget ? null : text;
}

export async function searchTableOrColumn(
  catalog: Catalog,
  queries: string[],
  scope?: string[],
  limit = 15,
  dbmlCharBudget = LLM_SEARCH_DBML_CHAR_BUDGET,
): Promise<SearchTableOrColumnResult> {
  const terms = queries.map((q) => q.trim()).filter(Boolean);
  if (terms.length === 0) return { format: "text", text: "no matches" };

  const tables = [...scopedTables(catalog, scope)];
  const tableByKey = new Map(
    tables.map((found) => [qualifiedName(found.conn.connectionName, found.table.schema, found.table.name), found]),
  );
  const meta = await loadMetadata(
    catalog,
    catalog.connections.map((c) => c.connectionId),
  );

  const tagsByConnection = new Map<string, Map<string, string[]>>();
  const tableTagsFor = (conn: ConnectionCatalog, schema: string | null, table: string): string[] => {
    let byTable = tagsByConnection.get(conn.connectionId);
    if (!byTable) {
      byTable = new Map(
        (meta.tableOverrides.get(conn.connectionId) ?? [])
          .filter((o) => o.tags.length > 0)
          .map((o) => [`${o.schema ?? ""}${KEY_SEPARATOR}${o.table}`, o.tags]),
      );
      tagsByConnection.set(conn.connectionId, byTable);
    }
    return byTable.get(`${schema ?? ""}${KEY_SEPARATOR}${table}`) ?? [];
  };

  const tableEntries: TableEntry[] = tables.map(({ conn, table: t }) => ({
    key: qualifiedName(conn.connectionName, t.schema, t.name),
    label: [t.name, t.comment ?? "", ...tableTagsFor(conn, t.schema, t.name)].join(" ").trim(),
  }));
  const columnEntries: ColumnEntry[] = tables.flatMap(({ conn, table: t }) =>
    t.columns.map((c) => ({ key: qualifiedName(conn.connectionName, t.schema, t.name), name: c.name })),
  );
  const mongoTables = tables.filter(({ conn }) => conn.engine === "mongo");
  const nestedEntries = await mapWithConcurrency(mongoTables, MONGO_COLLECTION_INTROSPECT_CONCURRENCY, async ({ conn, table: t }) => {
    const paths = await cached(
      ["ai-mongo-nested-paths", hashKey(conn.connectionId, t.name)],
      async () => {
        const config = await getConnection(conn.connectionName);
        if (!config) return [];
        const columns = collectionFieldColumns(await sampleCollection(config, t.name), FIELD_TREE_DEFAULT_DEPTH);
        return columns.map((c) => c.name).filter((name) => name.includes(".") || name.includes("[]"));
      },
      { ttl: AI_TOOL_CACHE_TTL_SECONDS },
    ).catch((): string[] => []);
    return paths.map((name) => ({ key: qualifiedName(conn.connectionName, t.schema, t.name), name }));
  });
  columnEntries.push(...nestedEntries.flat());
  const tableSearcher = new Searcher(tableEntries, { keySelector: (e) => e.label, threshold: SEARCH_MIN_SCORE });
  const columnSearcher = new Searcher(columnEntries, { keySelector: (e) => e.name, threshold: SEARCH_MIN_SCORE });

  const matchedColumnsByTable = new Map<string, Set<string>>();
  const bestScore = new Map<string, number>();
  const touch = (key: string, score: number) => {
    bestScore.set(key, Math.max(bestScore.get(key) ?? 0, score));
    return matchedColumnsByTable.get(key) ?? matchedColumnsByTable.set(key, new Set()).get(key)!;
  };

  for (const q of terms) {
    for (const hit of tableSearcher.search(q, { returnMatchData: true }).slice(0, limit)) {
      touch(hit.item.key, hit.score);
    }
    for (const hit of columnSearcher.search(q, { returnMatchData: true }).slice(0, limit)) {
      touch(hit.item.key, hit.score).add(hit.item.name);
    }
  }

  if (matchedColumnsByTable.size === 0) return { format: "text", text: "no matches" };

  const matchedKeys = [...matchedColumnsByTable.keys()].sort((a, b) => bestScore.get(b)! - bestScore.get(a)!);

  for (let shown = matchedKeys.length; shown >= 1; shown = Math.floor(shown / 2)) {
    const dbml = buildDBMLResult(catalog, meta, {
      matchedKeys: matchedKeys.slice(0, shown),
      matchedColumnsByTable,
      bestScore,
      tableByKey,
      charBudget: dbmlCharBudget,
    });
    if (dbml === null) continue;
    const rest = matchedKeys.slice(shown);
    return { format: "dbml", text: rest.length ? `${dbml}\n\n// More matches not shown: ${rest.join(", ")}` : dbml };
  }
  return { format: "dbml", text: `// Matches, too large to show in full: ${matchedKeys.join(", ")}` };
}

export function createSearchTableOrColumnTool(catalog: Catalog | OnDemandCatalog, scope?: string[]) {
  return tool({
    description:
      "Fuzzy-match table/column names and comments fleet-wide. Returns DBML of the best-matching tables plus their direct relations, most relevant first (score 1.0 = exact match); matches that don't fit are listed by name.",
    inputSchema: z.object({ queries: z.array(z.string()).min(1) }),
    execute: async ({ queries }) => (await searchTableOrColumn("catalog" in catalog ? catalog.catalog : catalog, queries, scope)).text,
    toModelOutput: ({ output }) => ({ type: "text", value: schema2prompt(output) }),
  });
}

export function searchTableOrColumnLabel(input: { queries?: string[] }): string {
  return `Searching schema for ${(input?.queries ?? []).map((q) => `"${q}"`).join(", ")}`;
}

export function searchTableOrColumnSummary(output: unknown): string {
  const text = String(output);
  if (text === "no matches") return text;
  const n = text.split("\n").filter((line) => line.startsWith("Table ")).length;
  return `found ${n} table${n === 1 ? "" : "s"}`;
}
