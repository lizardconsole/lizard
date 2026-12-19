import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { logAudit } from "@/lib/metadata/audit";
import { getDashboard, saveDashboardContent } from "@/lib/metadata/dashboard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { dashboardOptionsSchema, dashboardVariablesSchema, panelPositionSchema } from "@/lib/schemas/dashboard";
import { assertCanReadPanels, assertCanReadVariableConnections, assertDashboardEditAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const MAX_PANELS = 500;

const bodySchema = z.object({
  name: z.string().min(1).optional(),
  refreshSeconds: z.number().nullable().optional(),
  variables: dashboardVariablesSchema.optional(),
  options: dashboardOptionsSchema.optional(),
  panels: z
    .array(z.object({ id: z.uuid(), spec: blockSpecSchema }).and(panelPositionSchema))
    .max(MAX_PANELS)
    .refine((panels) => new Set(panels.map((p) => p.id)).size === panels.length, { message: "Panel ids must be unique" }),
  baseVersionId: z.number().int().nullable().optional(),
});

export async function PUT(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const { id } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardEditAccess(user, dash);
    const body = bodySchema.parse(await req.json());

    const incoming = new Map(body.panels.map((p) => [p.id, p]));
    const touched = dash.panels.filter((p) => {
      const next = incoming.get(p.id);
      return !next || JSON.stringify(next.spec) !== JSON.stringify(p.spec);
    });
    await assertCanReadPanels(user, touched);
    const saved = new Map(dash.panels.map((p) => [p.id, p]));
    const newSpecs = body.panels.filter((p) => {
      const before = saved.get(p.id);
      return !before || JSON.stringify(before.spec) !== JSON.stringify(p.spec);
    });
    const savedVars = new Map(dash.variables.map((v) => [v.name, v]));
    const changedVars = (body.variables ?? []).filter((v) => {
      const before = savedVars.get(v.name);
      return !before || JSON.stringify(before) !== JSON.stringify(v);
    });
    await assertCanReadVariableConnections(user, changedVars);
    await permission.connections([...new Set(newSpecs.flatMap((p) => p.spec.query.connections))]);

    await saveDashboardContent(id, body, user.id);
    logAudit({ actor: user.id, action: "dashboard_edited", sql: body.name ?? dash.name });
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
