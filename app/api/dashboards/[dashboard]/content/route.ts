import type { DashboardDefinition, PanelWithSpec } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { getDashboard, latestDashboardVersion, saveDashboardContent } from "@/lib/metadata/dashboard";
import { panelSchema } from "@/lib/schemas/block-spec";
import { dashboardOptionsSchema, dashboardVariablesSchema } from "@/lib/schemas/dashboard";
import { assertCanReadPanels, assertCanReadVariableConnections } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const MAX_PANELS = 500;

function panelQueryChanged(before: PanelWithSpec, after: PanelWithSpec): boolean {
  if (JSON.stringify(before.connections) !== JSON.stringify(after.connections)) return true;
  if (before.spec.query.sql !== after.spec.query.sql) return true;
  if (before.spec.query.dialect !== after.spec.query.dialect) return true;
  return before.spec.query.target !== after.spec.query.target;
}

const getBody = createBody(
  z.object({
    name: z.string().min(1).optional(),
    refreshSeconds: z.number().nullable().optional(),
    variables: dashboardVariablesSchema.optional(),
    options: dashboardOptionsSchema.optional(),
    panels: z
      .array(z.object({ id: z.uuid() }).and(panelSchema))
      .max(MAX_PANELS)
      .refine((panels) => new Set(panels.map((p) => p.id)).size === panels.length, { message: "Panel ids must be unique" }),
    baseVersionId: z.number().int().nullable().optional(),
  }),
);

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  await permission.dashboard(dashboard, "edit");
  const version = await latestDashboardVersion(dashboard);
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  const { panels, variables, options } = dash;
  return { panels, variables, options, versionId: version?.id ?? null } satisfies DashboardDefinition;
});

export const PUT = handler(getBody, getRouteParams, async function PUT(_req, body, { dashboard }) {
  const user = await permission.dashboard(dashboard, "edit");
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");

  const incoming = new Map(body.panels.map((p) => [p.id, p]));
  const touched = dash.panels.filter((p) => {
    const next = incoming.get(p.id);
    return !next || panelQueryChanged(p, next);
  });
  await assertCanReadPanels(user, touched);
  const saved = new Map(dash.panels.map((p) => [p.id, p]));
  const newSpecs = body.panels.filter((p) => {
    const before = saved.get(p.id);
    return !before || panelQueryChanged(before, p);
  });
  const savedVars = new Map(dash.variables.map((v) => [v.name, v]));
  const changedVars = (body.variables ?? []).filter((v) => {
    const before = savedVars.get(v.name);
    return !before || JSON.stringify(before) !== JSON.stringify(v);
  });
  await assertCanReadVariableConnections(user, changedVars);
  await permission.connections([...new Set(newSpecs.flatMap((p) => p.connections))]);

  await saveDashboardContent(dashboard, body, user.id);
  logAudit({ actor: user.id, action: "dashboard_edited", sql: body.name ?? dash.name });
  return { saved: true };
});
