import type { DashboardVariable, Panel, PanelResult } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { errorMessage } from "@/lib/errors";
import { sse } from "@/lib/sse";
import { runGuardedQueryBatch, type BatchQuerySpec, type BatchResultItem } from "@/lib/execute";
import { getDashboard } from "@/lib/metadata/dashboard";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { lockedPanelIds } from "@/lib/auth/session";
import { defaultDatetimeVariable, MissingVariablesError, substituteVariables, withVariableValues } from "@/lib/dashboard-variables";
import { DEFAULT_PANEL_CACHE_SECONDS, QUERY_BATCH_MAX_SIZE } from "@/config";
import { variableValuesSchema } from "@/lib/schemas/dashboard";

const getBody = createBody(
  z.object({
    panels: z.array(z.string().min(1)).min(1).max(QUERY_BATCH_MAX_SIZE),
    variables: variableValuesSchema,
  }),
);

const getRouteParams = createParams({ dashboard: z.string() });

interface PanelResultItem extends BatchResultItem {
  result: PanelResult | undefined;
  waiting?: boolean;
}

interface PanelBatch {
  failed: PanelResultItem[];
  batch: AsyncGenerator<BatchResultItem>;
  panels: ReadonlyMap<string, Panel>;
}

async function* panelResults({ failed, batch, panels }: PanelBatch): AsyncGenerator<PanelResultItem> {
  yield* failed;
  for await (const { id, result, error } of batch) {
    const connections = panels.get(id)?.connections ?? [];
    yield { id, result: result && { ...result, connections }, error };
  }
}

export const POST = handler(getBody, getRouteParams, async function POST(req, body, { dashboard }) {
  const user = await permission.dashboard(dashboard);
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  const definitions: DashboardVariable[] = [...dash.variables, defaultDatetimeVariable(dash.options.datetimeDefault)];
  const variables = withVariableValues(definitions, body.variables);
  const byId = new Map(dash.panels.map((p) => [p.id, p]));
  const panels = [...new Set(body.panels)].flatMap((panelId) => byId.get(panelId) ?? []);
  const locked = new Set(user.app ? await lockedPanelIds(user, panels) : []);
  const failed: PanelResultItem[] = [];
  const queries: BatchQuerySpec[] = [];
  for (const panel of panels) {
    if (locked.has(panel.id)) {
      failed.push({ id: panel.id, result: undefined, error: "This app can't read this panel's connections" });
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
      failed.push({ id: panel.id, result: undefined, error: errorMessage(e), waiting: e instanceof MissingVariablesError });
    }
  }
  const batch = runGuardedQueryBatch(queries, { actor: actorOf(user), signal: req.signal });
  return sse(panelResults({ failed, batch, panels: byId }));
});
