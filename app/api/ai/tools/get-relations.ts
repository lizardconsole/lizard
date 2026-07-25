// get_relations tool: real and virtual foreign keys touching one table, in
// either direction — lets the model discover a related table it wasn't told
// about up front (e.g. chasing a virtual FK from orders into a customers
// table in another connection), then describe_table it in turn.
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { getRelations } from "@/app/api/ai/catalog-tools";

export function createGetRelationsTool(catalog: Catalog) {
  return tool({
    description: "Real and virtual foreign keys touching one table, in either direction.",
    inputSchema: z.object({ connection: z.string(), schema: z.string(), table: z.string() }),
    execute: async ({ connection, schema, table }) => getRelations(catalog, connection, schema, table),
  });
}

export function getRelationsLabel(input: { connection?: string; schema?: string; table?: string }): string {
  return `Checking relations for ${input?.connection}.${input?.schema}.${input?.table}`;
}

export function getRelationsSummary(output: unknown): string {
  const text = String(output);
  if (text === "no relations found") return text;
  const n = text.split("\n").length;
  return `found ${n} relation${n === 1 ? "" : "s"}`;
}
