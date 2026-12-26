import type { DashboardVariable } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { errorMessage } from "@/lib/errors";
import { sse } from "@/lib/sse";
import { runGuardedQueryBatch, type BatchQuerySpec, type BatchResultItem } from "@/lib/execute";
import { getDashboard } from "@/lib/metadata/dashboard";
import { assertDashboardAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { defaultDatetimeVariable, substituteVariables, withVariableValues } from "@/lib/dashboard-variables";
import { DEFAULT_PANEL_CACHE_SECONDS, QUERY_BATCH_MAX_SIZE } from "@/config";
import { variableValuesSchema } from "@/lib/schemas/dashboard";

const getBody = createBody(
  z.object({
    panels: z.array(z.string().min(1)).min(1).max(QUERY_BATCH_MAX_SIZE),
    variables: variableValuesSchema,
  }),
);

const getRouteParams = createParams({ dashboard: z.string() });

async function* panelResults(failed: BatchResultItem[], batch: AsyncGenerator<BatchResultItem>): AsyncGenerator<BatchResultItem> {
  yield* failed;
  yield* batch;
}

export const POST = handler(getBody, getRouteParams, async function POST(req, body, { dashboard }) {
  const user = await permission();
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  await assertDashboardAccess(user, dash);
  const definitions: DashboardVariable[] = [...dash.variables, defaultDatetimeVariable(dash.options.datetimeDefault)];
  const variables = withVariableValues(definitions, body.variables);
  const byId = new Map(dash.panels.map((p) => [p.id, p]));
  const panels = [...new Set(body.panels)].flatMap((panelId) => byId.get(panelId) ?? []);
  const failed: BatchResultItem[] = [];
  const queries: BatchQuerySpec[] = [];
  for (const panel of panels) {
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
      failed.push({ id: panel.id, result: undefined, error: errorMessage(e) });
    }
  }
  return sse(panelResults(failed, runGuardedQueryBatch(queries, { actor: user.id, signal: req.signal })));
});
