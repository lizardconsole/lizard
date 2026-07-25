// search_schema tool: fuzzy-match table/column names and comments across the
// whole fleet. For questions phrased in business language ("revenue") that
// doesn't literally match a table/column name — a cheap first pass before
// describe_table narrows in on the right table.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { searchSchema } from "@/app/api/ai/catalog-tools";

export function createSearchSchemaTool(catalog: Catalog, scope?: string[]) {
  return tool({
    description: "Fuzzy-match table/column names and comments across the whole fleet.",
    inputSchema: z.object({ query: z.string() }),
    execute: async ({ query }) => searchSchema(catalog, query, scope),
  });
}

export function searchSchemaLabel(input: { query?: string }): string {
  return `Searching schema for "${input?.query}"`;
}

export function searchSchemaSummary(output: unknown): string {
  const text = String(output);
  if (text === "no matches") return text;
  const n = text.split("\n").length;
  return `found ${n} match${n === 1 ? "" : "es"}`;
}
