import type { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { RESULT_MAX_ROWS } from "@/config";
import { queryDialectSchema } from "@/lib/schemas/dashboard";
import { optional } from "@/lib/zod";
import { toToolResult } from "../tool-result";
import { runQuery, SAMPLE_ROWS } from "./actions";

const DESCRIPTION = `Read-only, to sample data or test an idea. Up to ${SAMPLE_ROWS} rows`;

const TEMPLATE_HELP = [
  "Can use filters: ${status | quote} for text and lists, ${col | ident} for table and column names, ${n | number}, ${n | int}.",
  "Dates need no quote: created_at >= ${day}. ${day | start: 'month', -1} and end move to the edge of a day, week, month, quarter or year, shifted by that many.",
  "${text | timestamp} turns text into a date. ${q | noLike | quote} and ${q | noRegex | quote} escape wildcards.",
  "[[ and status = ${status | quote} ]] is dropped when status is empty",
].join(" ");

const offset = z
  .number()
  .int()
  .min(0)
  .max(RESULT_MAX_ROWS - SAMPLE_ROWS);

const variableName = z.string().min(1);

const variableSchema = z.discriminatedUnion("type", [
  z.strictObject({ name: variableName, type: z.enum(["text", "number", "date", "datetime"]), value: z.string() }),
  z.strictObject({ name: variableName, type: z.literal("multiselect"), values: z.array(z.string()) }),
  z.strictObject({ name: variableName, type: z.enum(["daterange", "datetimerange"]), from: z.string(), to: z.string() }),
]);

const inputSchema = z.object({
  connections: z.array(z.string().min(1)).min(1).describe("Names or ids. More than one uses DuckDB SQL"),
  query: z.string().min(1).describe(TEMPLATE_HELP),
  variables: optional(z.array(variableSchema).describe("Filter values. Use text for select. ${_from} and ${_to} have defaults")),
  limit: optional(z.number().int().min(1).max(SAMPLE_ROWS)),
  offset: optional(offset),
  dialect: optional(queryDialectSchema.describe("Only for mongo shell syntax")),
});

export type VariableInput = z.infer<typeof variableSchema>;
export type QueryParams = z.infer<typeof inputSchema>;

export function registerQueryTool(server: McpServer, user: User): void {
  const config = { title: "Query", description: DESCRIPTION, inputSchema, annotations: { readOnlyHint: true } };
  server.registerTool("query", config, (input, ctx) => toToolResult(() => runQuery(input, { user, signal: ctx.mcpReq.signal })));
}
