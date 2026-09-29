import { tool } from "ai";
import { z } from "zod";
import { Searcher } from "fast-fuzzy";
import Papa from "papaparse";
import type { Catalog, ColumnOverride, ConnectionCatalog, TableInfo, TableOverride, VirtualFk } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { scopedTables, formatColumn, connectionNameResolver, type FoundTable } from "../catalog-text";
import { listColumnOverridesForConnection, listTableOverridesForConnection } from "@/lib/metadata/store";
import { findTableIn, incomingFksFor } from "@/lib/introspect/catalog-index";
import { connectionToDbml, dbmlTableKey, estimateDbmlChars, virtualFksToDbml } from "@/lib/introspect/dbml";
import { vfkMatchesSource, matchesGlob, resolveToSchema, isPattern } from "@/lib/introspect/virtual-fk";
import { AI_SEARCH_DBML_CHAR_BUDGET } from "@/config";

const SEARCH_MIN_SCORE = 0.65;
const RELATION_CONTEXT_NOTE = "included for relation context — not a search match";

interface TableEntry {
  key: string;
  label: string;
}

interface ColumnEntry {
  key: string;
  name: string;
}

export interface SearchTableOrColumnResult {
  format: "dbml" | "csv";
  text: string;
}

interface ConnectionGroup {
  conn: ConnectionCatalog;
  tables: TableInfo[];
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

function tableOverrideFor(meta: Metadata, connectionId: string, schema: string, table: string): TableOverride | undefined {
  return meta.tableOverrides.get(connectionId)?.find((o) => o.schema === schema && o.table === table);
}

function columnOverridesFor(meta: Metadata, connectionId: string, schema: string, table: string): ColumnOverride[] {
  return (meta.columnOverrides.get(connectionId) ?? []).filter((o) => o.schema === schema && o.table === table);
}

interface BuildDbmlResultOptions {
  matchedKeys: string[];
  matchedColumnsByTable: Map<string, Set<string>>;
  bestScore: Map<string, number>;
  tableByKey: Map<string, FoundTable>;
  charBudget: number;
}

function buildDbmlResult(
  catalog: Catalog,
  meta: Metadata,
  { matchedKeys, matchedColumnsByTable, bestScore, tableByKey, charBudget }: BuildDbmlResultOptions,
): string | null {
  const groups = new Map<string, ConnectionGroup>();

  const groupFor = (conn: ConnectionCatalog): ConnectionGroup => {
    const existing = groups.get(conn.connectionName);
    if (existing) return existing;
    const created: ConnectionGroup = { conn, tables: [], seen: new Set(), notes: new Map(), columnNotes: new Map() };
    groups.set(conn.connectionName, created);
    return created;
  };

  const addTable = (conn: ConnectionCatalog, table: TableInfo, note: string) => {
    const group = groupFor(conn);
    const key = dbmlTableKey(table.schema, table.name);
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
  const { resolveConnectionName } = meta;
  const vfkComments: string[] = [];
  const vfkRefLines: string[] = [];
  const seenVfkComment = new Set<string>();
  const seenVfkRef = new Set<string>();

  const addVfkComment = (vfk: VirtualFk) => {
    if (seenVfkComment.has(vfk.id)) return;
    seenVfkComment.add(vfk.id);
    const block = virtualFksToDbml([vfk], { resolveConnectionName, inScope: () => true });
    if (block) vfkComments.push(block);
  };

  const addVfkColumnNote = (group: ConnectionGroup, schema: string, table: string, column: string, note: string) => {
    const key = `${dbmlTableKey(schema, table)}.${column}`;
    if (!group.columnNotes.has(key)) group.columnNotes.set(key, note);
  };

  const applyVfkEdge = (
    vfk: VirtualFk,
    fromConn: ConnectionCatalog,
    fromTable: TableInfo,
    fromCol: string,
    toConn: ConnectionCatalog,
    toTable: TableInfo,
    toCol: string,
  ) => {
    addTable(fromConn, fromTable, RELATION_CONTEXT_NOTE);
    addTable(toConn, toTable, RELATION_CONTEXT_NOTE);
    addVfkColumnNote(
      groupFor(fromConn),
      fromTable.schema,
      fromTable.name,
      fromCol,
      `VIRTUAL RELATIONSHIP — no foreign key exists in the database — join to ${toConn.connectionName}.${toTable.schema}.${toTable.name}.${toCol}`,
    );
    addVfkColumnNote(
      groupFor(toConn),
      toTable.schema,
      toTable.name,
      toCol,
      `VIRTUAL RELATIONSHIP — no foreign key exists in the database — join to ${fromConn.connectionName}.${fromTable.schema}.${fromTable.name}.${fromCol}`,
    );
    if (fromConn.connectionId === toConn.connectionId && !seenVfkRef.has(vfk.id)) {
      seenVfkRef.add(vfk.id);
      vfkRefLines.push(`Ref: "${fromTable.schema}"."${fromTable.name}"."${fromCol}" > "${toTable.schema}"."${toTable.name}"."${toCol}"`);
    }
  };

  for (const key of matchedKeys) {
    const { conn, table } = tableByKey.get(key)!;

    for (const vfk of catalog.virtualFks) {
      if (!vfkMatchesSource(vfk, conn.connectionId, table.schema, table.name)) continue;
      if (vfk.pairs.length !== 1) {
        addVfkComment(vfk);
        continue;
      }
      const targetConn = connectionsById.get(vfk.toConnection);
      if (!targetConn || isPattern(vfk.toTable)) {
        addVfkComment(vfk);
        continue;
      }
      const targetSchema = resolveToSchema(vfk, table.schema);
      const targetTable = findTableIn(targetConn, targetSchema, vfk.toTable);
      if (!targetTable) continue;

      const [pair] = vfk.pairs;
      if (!pair) continue;
      applyVfkEdge(vfk, conn, table, pair.from, targetConn, targetTable, pair.to);
    }

    for (const vfk of catalog.virtualFks) {
      if (vfk.toConnection !== conn.connectionId || !matchesGlob(vfk.toTable, table.name)) continue;
      if (vfk.pairs.length !== 1) {
        addVfkComment(vfk);
        continue;
      }
      const sourceConn = connectionsById.get(vfk.fromConnection);
      if (!sourceConn || isPattern(vfk.fromTable)) {
        addVfkComment(vfk);
        continue;
      }
      const sourceTable = findTableIn(sourceConn, vfk.fromSchema, vfk.fromTable);
      if (!sourceTable) continue;

      const [pair] = vfk.pairs;
      if (!pair) continue;
      applyVfkEdge(vfk, sourceConn, sourceTable, pair.from, conn, table, pair.to);
    }
  }

  let totalChars = 0;
  for (const group of groups.values()) {
    totalChars += estimateDbmlChars(group.tables);
    if (totalChars > charBudget) return null;
  }

  const text = [
    ...[...groups.values()].map((group) => connectionToDbml(group.conn, group.tables, group.notes, group.columnNotes)),
    ...(vfkRefLines.length ? [vfkRefLines.join("\n")] : []),
    ...vfkComments,
  ].join("\n\n");
  return text.length > charBudget ? null : text;
}

function buildCsvResult(
  meta: Metadata,
  matchedKeys: string[],
  matchedColumnsByTable: Map<string, Set<string>>,
  bestScore: Map<string, number>,
  tableByKey: Map<string, FoundTable>,
): string {
  const data = matchedKeys.map((key) => {
    const { conn, table: t } = tableByKey.get(key)!;
    const colNames = matchedColumnsByTable.get(key)!;
    const widgets = new Map(columnOverridesFor(meta, conn.connectionId, t.schema, t.name).map((o) => [o.column, o.widget]));
    const details = [...colNames].map((name) => {
      const c = t.columns.find((col) => col.name === name)!;
      const base = formatColumn(c, t, widgets.get(name));
      return c.comment ? `${base} — ${c.comment}` : base;
    });
    return [key, bestScore.get(key)!.toFixed(2), details.join("; ")];
  });
  return Papa.unparse({ fields: ["table", "score", "columns"], data });
}

export async function searchTableOrColumn(
  catalog: Catalog,
  queries: string[],
  scope?: string[],
  limit = 15,
  dbmlCharBudget = AI_SEARCH_DBML_CHAR_BUDGET,
): Promise<SearchTableOrColumnResult> {
  const terms = queries.map((q) => q.trim()).filter(Boolean);
  if (terms.length === 0) return { format: "csv", text: "no matches" };

  const tables = [...scopedTables(catalog, scope)];
  const tableByKey = new Map(tables.map((found) => [`${found.conn.connectionName}.${found.table.schema}.${found.table.name}`, found]));
  const meta = await loadMetadata(catalog, catalog.connections.map((c) => c.connectionId));

  const tagsByConnection = new Map<string, Map<string, string[]>>();
  const tableTagsFor = (conn: ConnectionCatalog, schema: string, table: string): string[] => {
    let byTable = tagsByConnection.get(conn.connectionId);
    if (!byTable) {
      byTable = new Map(
        (meta.tableOverrides.get(conn.connectionId) ?? [])
          .filter((o) => o.tags.length > 0)
          .map((o) => [`${o.schema} ${o.table}`, o.tags]),
      );
      tagsByConnection.set(conn.connectionId, byTable);
    }
    return byTable.get(`${schema} ${table}`) ?? [];
  };

  const tableEntries: TableEntry[] = tables.map(({ conn, table: t }) => ({
    key: `${conn.connectionName}.${t.schema}.${t.name}`,
    label: [t.name, t.comment ?? "", ...tableTagsFor(conn, t.schema, t.name)].join(" ").trim(),
  }));
  const columnEntries: ColumnEntry[] = tables.flatMap(({ conn, table: t }) =>
    t.columns.map((c) => ({ key: `${conn.connectionName}.${t.schema}.${t.name}`, name: c.name })),
  );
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

  if (matchedColumnsByTable.size === 0) return { format: "csv", text: "no matches" };

  const matchedKeys = [...matchedColumnsByTable.keys()].sort((a, b) => bestScore.get(b)! - bestScore.get(a)!);

  const dbml = buildDbmlResult(catalog, meta, {
    matchedKeys,
    matchedColumnsByTable,
    bestScore,
    tableByKey,
    charBudget: dbmlCharBudget,
  });
  if (dbml !== null) return { format: "dbml", text: dbml };
  return { format: "csv", text: buildCsvResult(meta, matchedKeys, matchedColumnsByTable, bestScore, tableByKey) };
}

export function createSearchTableOrColumnTool(catalog: Catalog | OnDemandCatalog, scope?: string[]) {
  return tool({
    description:
      "Fuzzy-match table/column names and comments fleet-wide. Returns full DBML (matched tables plus their direct relations) when compact enough, otherwise falls back to a scored CSV summary. Results sorted by relevance score (1.0 = exact match) — prefer the top hit over a lower-scoring one when several tables match.",
    inputSchema: z.object({ queries: z.array(z.string()).min(1) }),
    execute: async ({ queries }) => (await searchTableOrColumn("catalog" in catalog ? catalog.catalog : catalog, queries, scope)).text,
  });
}

export function searchTableOrColumnLabel(input: { queries?: string[] }): string {
  return `Searching schema for ${(input?.queries ?? []).map((q) => `"${q}"`).join(", ")}`;
}

export function searchTableOrColumnSummary(output: unknown): string {
  const text = String(output);
  if (text === "no matches") return text;
  if (text.startsWith("table,score,columns")) {
    const n = text.trimEnd().split("\n").length - 1;
    return `found ${n} match${n === 1 ? "" : "es"}`;
  }
  const n = text.split("\n").filter((line) => line.startsWith("Table ")).length;
  return `found ${n} table${n === 1 ? "" : "s"}`;
}
