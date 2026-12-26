import type { DashboardVariableParams, ParamsProps } from "@/lib/types/route";
import type { DashboardVariable, QueryRequest } from "@/lib/types";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { runGuardedQuery } from "@/lib/execute";
import { getDashboard } from "@/lib/metadata/dashboard";
import { assertDashboardAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import {
  type AutocompleteVariable,
  autocompleteSuggestSql,
  defaultDatetimeVariable,
  DEFAULT_AUTOCOMPLETE_LIMIT,
  hasOptionList,
  optionLookupSql,
  optionParents,
  optionsFromResult,
  substituteVariables,
  valueLookupSql,
  withVariableValues,
} from "@/lib/dashboard-variables";
import { variableValuesSchema } from "@/lib/schemas/dashboard";
import { DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS, VARIABLE_OPTIONS_MAX_ROWS } from "@/config";

interface OptionFields {
  valueField?: string | undefined;
  labelField?: string | undefined;
  descriptionField?: string | undefined;
}

const bodySchema = z.object({ q: z.string().default(""), value: z.string().optional(), variables: variableValuesSchema });

interface SelectedValueLookup {
  request: QueryRequest;
  variable: AutocompleteVariable;
  value: string;
  parents: DashboardVariable[];
  actor: string;
  signal: AbortSignal;
}

async function selectedValueSql({ request, variable, value, parents, actor, signal }: SelectedValueLookup): Promise<string> {
  const lookup = valueLookupSql(variable.sql, value, variable.dialect, parents);
  if (lookup) return lookup;
  if (variable.dialect === "mongo") return request.sql;
  const sql = autocompleteSuggestSql(variable.sql, "", variable.dialect, parents);
  const column = variable.valueField ?? (await runGuardedQuery({ ...request, sql, maxRows: 1 }, { actor, signal })).columns[0]?.name;
  return column ? optionLookupSql(sql, column, value, variable.dialect) : sql;
}

export async function POST(req: Request, { params }: ParamsProps<DashboardVariableParams>) {
  try {
    const user = await permission();
    const { id, name } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardAccess(user, dash);
    const { q, value, variables } = bodySchema.parse(await req.json().catch(() => ({})));
    const variable = dash.variables.find((v) => v.name === name);
    const definitions: DashboardVariable[] = [...dash.variables, defaultDatetimeVariable(dash.options.datetimeDefault)];
    const parents = variable ? optionParents(variable, withVariableValues(definitions, variables)) : [];
    let request: QueryRequest;
    let fields: OptionFields;
    if (variable?.type === "autocomplete") {
      fields = variable;
      request = {
        target: variable.target,
        connections: variable.connections,
        sql: autocompleteSuggestSql(variable.sql, value ?? q, variable.dialect, parents),
        dialect: variable.dialect,
        maxRows: variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT,
        cacheSeconds: DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
      };
      if (value !== undefined) {
        request.sql = await selectedValueSql({ request, variable, value, parents, actor: user.id, signal: req.signal });
      }
    } else if (variable && hasOptionList(variable) && variable.source.kind === "query") {
      const { source } = variable;
      fields = source;
      request = {
        target: source.target,
        connections: source.connections,
        sql: substituteVariables(source.sql, parents, source.dialect),
        dialect: source.dialect,
        maxRows: VARIABLE_OPTIONS_MAX_ROWS,
      };
    } else {
      return fail(new Error(`Variable ${name} has no options query`));
    }
    request.cacheSeconds = DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS;
    const result = await runGuardedQuery(request, { actor: user.id, signal: req.signal });
    return ok(optionsFromResult(result, fields.valueField, fields.labelField, fields.descriptionField));
  } catch (e) {
    return fail(e);
  }
}
