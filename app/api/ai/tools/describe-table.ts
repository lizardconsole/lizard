// describe_table tool: full column list (types, pk/fk/enum/nullable) for
// exactly one table — the on-demand "read a file" step. The model must call
// this for every table its SQL references; it's never handed a full schema
// dump up front (see lib/ai/catalog-tools.ts's buildSkeleton for what it
// gets instead).
import { tool } from "ai";
import { z } from "zod";
import type { Catalog } from "@/lib/types";
import { describeTable } from "@/app/api/ai/catalog-tools";

export function createDescribeTableTool(catalog: Catalog) {
  return tool({
    description: "Full column list (types, pk/fk/enum/nullable) for exactly one table.",
    inputSchema: z.object({ connection: z.string(), schema: z.string(), table: z.string() }),
    execute: async ({ connection, schema, table }) => describeTable(catalog, connection, schema, table),
  });
}

export function describeTableLabel(input: { connection?: string; schema?: string; table?: string }): string {
  return `Reading ${input?.connection}.${input?.schema}.${input?.table}`;
}
