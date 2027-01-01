import type { DashboardVariable, DateRangeVariable, QueryDialect, QuerySpec } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import type { QueriesParams, QueryParams, VariableInput } from "./tool";
import { MCP_MAX_ROWS } from "@/config";
import { actorOf } from "@/lib/auth/actor";
import { defaultDatetimeVariable, FROM_VARIABLE_NAME, substituteVariables, TO_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { runGuardedQuery } from "@/lib/execute";
import { abort } from "@/lib/handler";
import { dialectForEngines, targetForEngines } from "@/lib/query-target";
import { requireConnections } from "../access";
import { toolError, type ActionContext } from "../tool-result";

const MAX_CELL_LENGTH = 500;

export interface ResolvedQuery {
  connections: string[];
  query: QuerySpec;
}

interface QuerySample {
  sql?: string;
  columns: string[];
  rows: unknown[][];
  hasMore: boolean;
}

interface FailedQuery {
  error: string;
}

type QueryRun = QuerySample | FailedQuery;

interface SampleOptions extends ActionContext {
  limit?: number | undefined;
  offset?: number | undefined;
}

function parsedText(text: string): unknown {
  if (!text.startsWith("{") && !text.startsWith("[")) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function shortCell(value: unknown): unknown {
  if (value === null || (typeof value !== "string" && typeof value !== "object")) return value;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text.length > MAX_CELL_LENGTH) return `${text.slice(0, MAX_CELL_LENGTH)}… (cut, ${text.length} characters)`;
  return typeof value === "string" ? parsedText(value) : value;
}

export function shortRows(columns: string[], rows: Record<string, unknown>[]): unknown[][] {
  return rows.map((row) => columns.map((name) => shortCell(row[name])));
}

function toDashboardVariable(input: VariableInput): DashboardVariable {
  if (input.type === "multiselect") return { ...input, label: input.name, source: { kind: "static", options: [] } };
  return { ...input, label: input.name };
}

function datetimeRange(inputs: VariableInput[]): DateRangeVariable {
  const range = defaultDatetimeVariable();
  for (const input of inputs) {
    if (!("value" in input)) continue;
    if (input.name === FROM_VARIABLE_NAME) range.from = input.value;
    if (input.name === TO_VARIABLE_NAME) range.to = input.value;
  }
  return range;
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
  { user, signal, limit = MCP_MAX_ROWS, offset: start = 0 }: SampleOptions,
): Promise<QuerySample> {
  const end = start + limit;
  const result = await runGuardedQuery({ ...query, connections, maxRows: end + 1 }, { actor: actorOf(user), signal });
  const columns = result.columns.map((c) => c.name);
  return {
    columns,
    rows: shortRows(columns, result.rows.slice(start, end)),
    hasMore: result.rows.length > end,
  };
}

export async function runQueries({ queries }: QueriesParams, ctx: ActionContext): Promise<QueryRun[]> {
  return Promise.all(
    queries.map(async function run(params): Promise<QueryRun> {
      try {
        return await runQuery(params, ctx);
      } catch (e) {
        return { error: toolError(e) };
      }
    }),
  );
}

async function runQuery(params: QueryParams, { user, signal }: ActionContext): Promise<QuerySample> {
  const { limit, offset, variables: inputs = [] } = params;
  const { connections, query } = await resolveQuery(user, params.connections, params.query, params.dialect);
  const variables = [...inputs.map(toDashboardVariable), datetimeRange(inputs)];
  const sql = substituteVariables(query.sql, variables, query.dialect);
  const resolved: ResolvedQuery = { connections, query: { ...query, sql } };
  if (sql === query.sql) return sampleQuery(resolved, { user, signal, limit, offset });
  try {
    return { sql, ...(await sampleQuery(resolved, { user, signal, limit, offset })) };
  } catch (e) {
    abort.badRequest(`${toolError(e)}\n\nGenerated SQL:\n${sql}`);
  }
}
