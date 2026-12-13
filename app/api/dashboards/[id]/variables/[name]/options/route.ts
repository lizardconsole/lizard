import type { DashboardVariableParams, ParamsProps } from "@/lib/types/route";
import type { DashboardVariable, QueryRequest } from "@/lib/types";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { runGuardedQuery } from "@/lib/execute";
import { getDashboard } from "@/lib/metadata/dashboard";
import { assertDashboardAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import {
  autocompleteSuggestSql,
  defaultDatetimeVariable,
  DEFAULT_AUTOCOMPLETE_LIMIT,
  hasOptionList,
  optionLookupSql,
  optionParents,
  substituteVariables,
  withVariableValues,
} from "@/lib/dashboard-variables";
import { variableValuesSchema } from "@/lib/schemas/dashboard";
import { DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS } from "@/config";

const bodySchema = z.object({ q: z.string().default(""), value: z.string().optional(), variables: variableValuesSchema });

async function lookupSql(request: QueryRequest, valueField: string | undefined, value: string, actor: string, signal: AbortSignal) {
  if (request.dialect === "mongo") return request.sql;
  const column = valueField ?? (await runGuardedQuery({ ...request, maxRows: 1 }, { actor, signal })).columns[0]?.name;
  return column ? optionLookupSql(request.sql, column, value, request.dialect) : request.sql;
}

export async function POST(req: Request, { params }: ParamsProps<DashboardVariableParams>) {
  try {
    const user = await permission();
    const { id, name } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    await assertDashboardAccess(user, dash);
    const { q, value, variables } = bodySchema.parse(await req.json().catch(() => ({})));
    const variable = dash.variables.find((v) => v.name === name);
    const definitions: DashboardVariable[] = [...dash.variables, defaultDatetimeVariable(dash.options.datetimeDefault)];
    const parents = variable ? optionParents(variable, withVariableValues(definitions, variables)) : [];
    let request: QueryRequest;
    if (variable?.type === "autocomplete") {
      request = {
        target: variable.target,
        connections: variable.connections,
        sql: autocompleteSuggestSql(variable.sql, value ?? q, variable.dialect, parents),
        dialect: variable.dialect,
        maxRows: variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT,
        cacheSeconds: DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
      };
      if (value !== undefined && variable.dialect !== "mongo") {
        request.sql = autocompleteSuggestSql(variable.sql, "", variable.dialect, parents);
        request.sql = await lookupSql(request, variable.valueField, value, user.id, req.signal);
      }
    } else if (variable && hasOptionList(variable) && variable.source.kind === "query") {
      const { source } = variable;
      request = {
        target: source.target,
        connections: source.connections,
        sql: substituteVariables(source.sql, parents, source.dialect),
        dialect: source.dialect,
      };
    } else {
      return fail(new Error(`Variable ${name} has no options query`));
    }
    request.cacheSeconds = DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS;
    return ok(await runGuardedQuery(request, { actor: user.id, signal: req.signal }));
  } catch (e) {
    return fail(e);
  }
}
