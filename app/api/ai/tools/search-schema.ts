// search_schema tool: fuzzy-match table/column names and comments across the
// whole fleet. For questions phrased in business language ("revenue") that
// doesn't literally match a table/column name — a cheap first pass before
// describe_table narrows in on the right table.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";

function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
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
  const terms = queries.map((q) => q.trim().toLowerCase()).filter(Boolean);
  if (terms.length === 0) return "no matches";
  const matchedColumnsByTable = new Map<string, Set<string>>();
  for (const q of terms) {
    let count = 0;
    outer: for (const conn of catalog.connections) {
      if (!inScope(conn.connectionName, scope) || conn.error) continue;
      for (const schema of conn.schemas) {
        for (const t of schema.tables) {
          const matchedCols = t.columns.filter((c) => c.name.toLowerCase().includes(q)).map((c) => c.name);
          const tableMatches = t.name.toLowerCase().includes(q) || (t.comment?.toLowerCase().includes(q) ?? false);
          if (matchedCols.length === 0 && !tableMatches) continue;
          const key = `${conn.connectionName}.${schema.name}.${t.name}`;
          const cols = matchedColumnsByTable.get(key) ?? new Set<string>();
          matchedCols.forEach((c) => cols.add(c));
          matchedColumnsByTable.set(key, cols);
          count++;
          if (count >= limit) break outer;
        }
      }
    }
  }
  if (matchedColumnsByTable.size === 0) return "no matches";
  return [...matchedColumnsByTable.entries()]
    .map(([key, cols]) => `${key}${cols.size ? ` (cols: ${[...cols].join(", ")})` : ""}`)
    .join("\n");
}

export function createSearchSchemaTool(catalog: Catalog, scope?: string[]) {
  return tool({
    description: "Fuzzy-match table/column names and comments fleet-wide.",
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
  const n = text.split("\n").length;
  return `found ${n} match${n === 1 ? "" : "es"}`;
}
