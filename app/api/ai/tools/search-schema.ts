// search_schema tool: fuzzy-match table/column names and comments across the
// whole fleet. For questions phrased in business language ("revenue") that
// doesn't literally match a table/column name — a cheap first pass before
// describe_table narrows in on the right table.
import { tool } from "ai";
import { z } from "zod";
import { Searcher } from "fast-fuzzy";
import Papa from "papaparse";
import type { Catalog } from "@/lib/types";
import { scopedTables, formatColumn } from "../catalog-text";
import { getColumnOverrides } from "@/lib/metadata/store";

const SEARCH_MIN_SCORE = 0.65;

interface TableEntry {
  key: string;
  label: string;
}

interface ColumnEntry {
  key: string;
  name: string;
}

// Takes multiple queries in one call (e.g. ["users", "customers"]) so the
// model can check several business terms at once instead of spending a
// separate tool call per term — a table matching more than one term is
// still reported once, with every matched column merged together.
//
// `limit` applies PER TERM, not to the combined total: searching each term
// independently and merging afterward means a broad early term (say "user"
// matching a dozen tables) can never use up the whole budget and starve a
// later, narrower term (say "teacher") that hadn't been checked yet.
//
// Returns plain text, not structured objects: this goes straight back into
// the model's context, and a JSON array of objects repeats every key name
// per hit for no benefit the model needs — a compact line per hit is the
// same information at a fraction of the tokens.
export function searchSchema(catalog: Catalog, queries: string[], scope?: string[], limit = 15): string {
  const terms = queries.map((q) => q.trim()).filter(Boolean);
  if (terms.length === 0) return "no matches";

  const tables = [...scopedTables(catalog, scope)];
  const tableByKey = new Map(
    tables.map((found) => [`${found.conn.connectionName}.${found.table.schema}.${found.table.name}`, found]),
  );
  const tableEntries: TableEntry[] = tables.map(({ conn, table: t }) => ({
    key: `${conn.connectionName}.${t.schema}.${t.name}`,
    label: [t.name, t.comment ?? ""].join(" ").trim(),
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

  if (matchedColumnsByTable.size === 0) return "no matches";
  const data = [...matchedColumnsByTable.entries()]
    .sort(([a], [b]) => bestScore.get(b)! - bestScore.get(a)!)
    .map(([key, colNames]) => {
      const { conn, table: t } = tableByKey.get(key)!;
      const widgets = new Map(getColumnOverrides(conn.connectionId, t.schema, t.name).map((o) => [o.column, o.widget]));
      const details = [...colNames].map((name) => {
        const c = t.columns.find((col) => col.name === name)!;
        const base = formatColumn(c, t, widgets.get(name));
        return c.comment ? `${base} — ${c.comment}` : base;
      });
      return [key, bestScore.get(key)!.toFixed(2), details.join("; ")];
    });
  return Papa.unparse({ fields: ["table", "score", "columns"], data });
}

export function createSearchSchemaTool(catalog: Catalog, scope?: string[]) {
  return tool({
    description:
      "Fuzzy-match table/column names and comments fleet-wide. Results sorted by relevance score (1.0 = exact match) — prefer the top hit over a lower-scoring one when several tables match.",
    inputSchema: z.object({ queries: z.array(z.string()).min(1) }),
    execute: async ({ queries }) => searchSchema(catalog, queries, scope),
  });
}

export function searchSchemaLabel(input: { queries?: string[] }): string {
  return `Searching schema for ${(input?.queries ?? []).map((q) => `"${q}"`).join(", ")}`;
}

export function searchSchemaSummary(output: unknown): string {
  const text = String(output);
  if (text === "no matches") return text;
  const n = text.trimEnd().split("\n").length - 1;
  return `found ${n} match${n === 1 ? "" : "es"}`;
}
