import type { AbortOptions, Dashboard, DashboardVariable, PanelResult } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { DEFAULT_PANEL_CACHE_SECONDS } from "@/config";
import { actorOf } from "@/lib/auth/actor";
import { lockedPanelIds } from "@/lib/auth/session";
import {
  defaultDatetimeVariable,
  MissingVariablesError,
  substituteVariables,
  withVariableValues,
  type VariableValues,
} from "@/lib/dashboard-variables";
import { errorMessage } from "@/lib/errors";
import { runGuardedQueryBatch, type BatchQuerySpec, type BatchResultItem } from "@/lib/execute";

export interface PanelResultItem extends BatchResultItem {
  result: PanelResult | undefined;
  waiting?: boolean;
}

interface RunPanelsOptions extends AbortOptions {
  panelIds: string[];
  values: VariableValues;
}

export async function* runPanels(
  user: User,
  dashboard: Dashboard,
  { panelIds, values, signal }: RunPanelsOptions,
): AsyncGenerator<PanelResultItem> {
  const definitions: DashboardVariable[] = [...dashboard.variables, defaultDatetimeVariable(dashboard.options.datetimeDefault)];
  const variables = withVariableValues(definitions, values);
  const byId = new Map(dashboard.panels.map((p) => [p.id, p]));
  const panels = [...new Set(panelIds)].flatMap((id) => byId.get(id) ?? []);
  const locked = new Set(user.app ? await lockedPanelIds(user, panels) : []);
  const queries: BatchQuerySpec[] = [];
  for (const panel of panels) {
    if (locked.has(panel.id)) {
      yield { id: panel.id, result: undefined, error: "This app can't read this panel's connections" };
      continue;
    }
    const { query } = panel.spec;
    try {
      queries.push({
        id: panel.id,
        target: query.target,
        connections: panel.connections,
        sql: substituteVariables(query.sql, variables, query.dialect),
        dialect: query.dialect,
        cacheSeconds: panel.spec.cacheSeconds ?? DEFAULT_PANEL_CACHE_SECONDS,
      });
    } catch (e) {
      yield { id: panel.id, result: undefined, error: errorMessage(e), waiting: e instanceof MissingVariablesError };
    }
  }
  for await (const { id, result, error } of runGuardedQueryBatch(queries, { actor: actorOf(user), signal })) {
    const connections = byId.get(id)?.connections ?? [];
    yield { id, result: result && { ...result, connections }, error };
  }
}
