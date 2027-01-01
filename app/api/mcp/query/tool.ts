import type { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { MCP_MAX_ROWS, RESULT_MAX_ROWS } from "@/config";
import { queryDialectSchema } from "@/lib/schemas/dashboard";
import { lines } from "@/lib/str";
import { optional } from "@/lib/zod";
import { toToolResult } from "../tool-result";
import { runQueries } from "./actions";

const DESCRIPTION = `Read-only, up to ${MCP_MAX_ROWS} rows each. Use it to see how values are stored before filtering on them, and to test the SQL of panels`;

const CONNECTIONS_HELP = lines(
  "Names or ids",
  "Several: DuckDB SQL, with table names as get-dbml prints them for the same connections, like shop.public.orders or support.tickets",
  "One: its own SQL. Mongo takes DuckDB SQL, or shell syntax with dialect mongo",
);

const TEMPLATE_HELP = lines(
  "Liquid template, with ${ } instead of {{ }}",
  "Date variables hold a Date, printed as the engine's own timestamp: TIMESTAMP '…' in SQL, ISODate(…) in mongo. Don't quote it",
  "[[ and status = ${status | quote} ]] is dropped when status is empty",
  "Custom filters:",
  "quote(string | string[]): 'a' or 'a', 'b'",
  "ident(string): quoted table or column name",
  "number(string): number",
  "int(string): number",
  "timestamp(string): Date",
  "start(Date, unit = 'day', shift = 0): Date",
  "end(Date, unit = 'day', shift = 0): Date",
  "noLike(string): string, escapes % and _, then quote",
  "noRegex(string): string, escapes regex, then quote",
  "Units: hour, day, week, month, quarter, year",
);

const offset = z
  .number()
  .int()
  .min(0)
  .max(RESULT_MAX_ROWS - MCP_MAX_ROWS);

const variableName = z.string().min(1);

const variableSchema = z.discriminatedUnion("type", [
  z.strictObject({ name: variableName, type: z.enum(["text", "number", "date", "datetime"]), value: z.string() }),
  z.strictObject({ name: variableName, type: z.literal("multiselect"), values: z.array(z.string()) }),
  z.strictObject({ name: variableName, type: z.enum(["daterange", "datetimerange"]), from: z.string(), to: z.string() }),
]);

const querySchema = z.strictObject({
  connections: z.array(z.string().min(1)).min(1).describe(CONNECTIONS_HELP),
  query: z.string().min(1).describe(TEMPLATE_HELP),
  variables: optional(z.array(variableSchema).describe("Filter values. For a select or autocomplete filter, send type text. _from and _to can be sent as datetime")),
  limit: optional(z.number().int().min(1).max(MCP_MAX_ROWS)),
  offset: optional(offset),
  dialect: optional(queryDialectSchema.describe("Only for mongo shell syntax")),
});

const inputSchema = z.strictObject({
  queries: z.array(querySchema).min(1).describe("Run together, results in the same order"),
});

export type VariableInput = z.infer<typeof variableSchema>;
export type QueryParams = z.infer<typeof querySchema>;
export type QueriesParams = z.infer<typeof inputSchema>;

export function registerQueryTool(server: McpServer, user: User): void {
  const config = { title: "Query", description: DESCRIPTION, inputSchema, annotations: { readOnlyHint: true } };
  server.registerTool("query", config, (input, ctx) => toToolResult(runQueries(input, { user, signal: ctx.mcpReq.signal })));
}
