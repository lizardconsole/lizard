import type { DashboardVariable, QueryRequest, VariableOption } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { actorOf, type Actor } from "@/lib/auth/actor";
import { createBody, createParams, handler } from "@/lib/handler";
import { runGuardedQuery } from "@/lib/execute";
import { getDashboardVariables } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";
import {
  type AutocompleteVariable,
  autocompleteSuggestSQL,
  defaultDatetimeVariable,
  DEFAULT_AUTOCOMPLETE_LIMIT,
  optionLookupSQL,
  optionParents,
  optionsFromResult,
  valueLookupSQL,
  withVariableValues,
} from "@/lib/dashboard-variables";
import { variableValuesSchema } from "@/lib/schemas/dashboard";
import { DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS } from "@/config";
import { sourceOptions } from "../../source-options";

const getBody = createBody(z.object({ _q: z.string().default(""), value: z.string().optional(), variables: variableValuesSchema }));

const getRouteParams = createParams({ dashboard: z.string(), name: z.string() });

interface SelectedValueLookup {
  request: QueryRequest;
  variable: AutocompleteVariable;
  value: string;
  parents: DashboardVariable[];
  actor: Actor;
  signal: AbortSignal;
}

async function selectedValueSql({ request, variable, value, parents, actor, signal }: SelectedValueLookup): Promise<string> {
  const lookup = valueLookupSQL(variable.sql, value, variable.dialect, parents);
  if (lookup) return lookup;
  if (variable.dialect === "mongo") return request.sql;
  const sql = autocompleteSuggestSQL(variable.sql, "", variable.dialect, parents);
  const column = variable.valueField ?? (await runGuardedQuery({ ...request, sql, maxRows: 1 }, { actor, signal })).columns[0]?.name;
  return column ? optionLookupSQL(sql, column, value, variable.dialect) : sql;
}

interface AutocompleteRun {
  variable: AutocompleteVariable;
  q: string;
  value: string | undefined;
  definitions: DashboardVariable[];
  user: User;
  signal: AbortSignal;
}

async function autocompleteOptions({ variable, q, value, definitions, user, signal }: AutocompleteRun): Promise<VariableOption[]> {
  await permission.dashboard.variables(user, "read", [variable]);
  const actor = actorOf(user);
  const parents = optionParents(variable, definitions);
  const request: QueryRequest = {
    target: variable.target,
    connections: variable.connections,
    sql: autocompleteSuggestSQL(variable.sql, value ?? q, variable.dialect, parents),
    dialect: variable.dialect,
    maxRows: variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT,
    cacheSeconds: DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
  };
  if (value !== undefined) request.sql = await selectedValueSql({ request, variable, value, parents, actor, signal });
  const result = await runGuardedQuery(request, { actor, signal });
  return optionsFromResult(result, variable.valueField, variable.labelField, variable.descriptionField);
}

export const POST = handler(getBody, getRouteParams, async function POST(req, { _q: q, value, variables }, { dashboard, name }) {
  const user = await permission.dashboard(dashboard);
  const dash = await getDashboardVariables(dashboard);
  const definitions = withVariableValues([...dash.variables, defaultDatetimeVariable(dash.options.datetimeDefault)], variables);
  const variable = dash.variables.find((v) => v.name === name);
  const run = { definitions, user, signal: req.signal };
  if (variable?.type === "autocomplete") return await autocompleteOptions({ ...run, variable, q, value });
  return await sourceOptions({ ...run, variable, name });
});
