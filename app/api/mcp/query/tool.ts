import type { McpServer } from "@modelcontextprotocol/server";
import type { QueryDialect, QuerySpec } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { RESULT_MAX_ROWS } from "@/config";
import { actorOf } from "@/lib/auth/actor";
import { runGuardedQuery } from "@/lib/execute";
import { abort } from "@/lib/handler";
import { dialectForEngines, targetForEngines } from "@/lib/query-target";
import { queryDialectSchema } from "@/lib/schemas/dashboard";
import { optional } from "@/lib/zod";
import { requireConnections } from "../access";
import { toToolResult, type ActionContext } from "../tool-result";

const SAMPLE_ROWS = 5;

const DESCRIPTION = `Run a read-only query to sample data or test an idea. Up to ${SAMPLE_ROWS} rows. Several connections: DuckDB SQL.`;

const offset = z
  .number()
  .int()
  .min(0)
  .max(RESULT_MAX_ROWS - SAMPLE_ROWS);

const inputSchema = z.object({
  connections: z.array(z.string().min(1)).min(1).describe("Connection names or ids"),
  query: z.string().min(1),
  limit: optional(z.number().int().min(1).max(SAMPLE_ROWS)),
  offset: optional(offset),
  dialect: optional(queryDialectSchema.describe("Only needed for mongo shell syntax")),
});

export interface ResolvedQuery {
  connections: string[];
  query: QuerySpec;
}

interface QuerySample {
  columns: string[];
  rows: Record<string, unknown>[];
  hasMore: boolean;
}

interface SampleOptions extends ActionContext {
  limit?: number | undefined;
  offset?: number | undefined;
}

export async function resolveQuery(user: User, names: string[], sql: string, dialect: QueryDialect | undefined): Promise<ResolvedQuery> {
  const configs = await requireConnections(user, names);
  const connections = configs.map((c) => c.id);
  if (dialect === "mongo") return { connections, query: { target: "single", sql, dialect } };
  const engines = configs.map((c) => c.engine);
  const target = targetForEngines(engines);
  const resolved = dialectForEngines(target, engines);
  if (dialect && dialect !== resolved) abort.badRequest(`These connections use the ${resolved} dialect, not ${dialect}`);
  return { connections, query: { target, sql, dialect: resolved } };
}

async function sampleQuery(
  { connections, query }: ResolvedQuery,
  { user, signal, limit = SAMPLE_ROWS, offset: start = 0 }: SampleOptions,
): Promise<QuerySample> {
  const end = start + limit;
  const result = await runGuardedQuery({ ...query, connections, maxRows: end + 1 }, { actor: actorOf(user), signal });
  return {
    columns: result.columns.map((c) => c.name),
    rows: result.rows.slice(start, end),
    hasMore: result.rows.length > end,
  };
}

export function registerQueryTool(server: McpServer, user: User): void {
  server.registerTool("query", { title: "Query", description: DESCRIPTION, inputSchema }, (input, ctx) =>
    toToolResult(async () => {
      const resolved = await resolveQuery(user, input.connections, input.query, input.dialect);
      return sampleQuery(resolved, { user, signal: ctx.mcpReq.signal, limit: input.limit, offset: input.offset });
    }),
  );
}
