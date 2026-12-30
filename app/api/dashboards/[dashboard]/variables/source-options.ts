import type { DashboardVariable, VariableOption } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { runGuardedQuery } from "@/lib/execute";
import { hasOptionList, optionParents, optionsFromResult, substituteVariables } from "@/lib/dashboard-variables";
import { DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS, VARIABLE_OPTIONS_MAX_ROWS } from "@/config";

export interface SourceOptionsRun {
  variable: DashboardVariable | undefined;
  name: string;
  definitions: DashboardVariable[];
  user: User;
  signal: AbortSignal;
}

export async function sourceOptions({ variable, name, definitions, user, signal }: SourceOptionsRun): Promise<VariableOption[]> {
  if (!variable || !hasOptionList(variable) || variable.source.kind !== "query") throw new Error(`Variable ${name} has no options query`);
  await permission.dashboard.variables(user, "read", [variable]);
  const { source } = variable;
  const parents = optionParents(variable, definitions);
  const result = await runGuardedQuery(
    {
      target: source.target,
      connections: source.connections,
      sql: substituteVariables(source.sql, parents, source.dialect),
      dialect: source.dialect,
      maxRows: VARIABLE_OPTIONS_MAX_ROWS,
      cacheSeconds: DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
    },
    { actor: actorOf(user), signal },
  );
  return optionsFromResult(result, source.valueField, source.labelField);
}
