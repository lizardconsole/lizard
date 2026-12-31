import type { DashboardVariable, QueryDialect, QuerySpec } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import type { QueryParams, VariableInput } from "./tool";
import { actorOf } from "@/lib/auth/actor";
import { defaultDatetimeVariable, substituteVariables } from "@/lib/dashboard-variables";
import { runGuardedQuery } from "@/lib/execute";
import { abort } from "@/lib/handler";
import { dialectForEngines, targetForEngines } from "@/lib/query-target";
import { requireConnections } from "../access";
import { toolError, type ActionContext } from "../tool-result";

export const SAMPLE_ROWS = 5;

const MAX_CELL_LENGTH = 500;

export interface ResolvedQuery {
  connections: string[];
  query: QuerySpec;
}

interface QuerySample {
  sql?: string;
  columns: string[];
  rows: Record<string, unknown>[];
  hasMore: boolean;
}

interface SampleOptions extends ActionContext {
  limit?: number | undefined;
  offset?: number | undefined;
}

function shortCell(value: unknown): unknown {
  if (value === null || (typeof value !== "string" && typeof value !== "object")) return value;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text.length <= MAX_CELL_LENGTH) return value;
  return `${text.slice(0, MAX_CELL_LENGTH)}… (cut, ${text.length} characters)`;
}

export function shortRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, shortCell(value)])));
}

function toDashboardVariable(input: VariableInput): DashboardVariable {
  if (input.type === "multiselect") return { ...input, label: input.name, source: { kind: "static", options: [] } };
  return { ...input, label: input.name };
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
    rows: shortRows(result.rows.slice(start, end)),
    hasMore: result.rows.length > end,
  };
}

export async function runQuery(params: QueryParams, { user, signal }: ActionContext): Promise<QuerySample> {
  const { limit, offset } = params;
  const { connections, query } = await resolveQuery(user, params.connections, params.query, params.dialect);
  const variables = [...(params.variables ?? []).map(toDashboardVariable), defaultDatetimeVariable()];
  const sql = substituteVariables(query.sql, variables, query.dialect);
  const resolved: ResolvedQuery = { connections, query: { ...query, sql } };
  if (sql === query.sql) return sampleQuery(resolved, { user, signal, limit, offset });
  try {
    return { sql, ...(await sampleQuery(resolved, { user, signal, limit, offset })) };
  } catch (e) {
    abort.badRequest(`${toolError(e)}\n\nGenerated SQL:\n${sql}`);
  }
}
