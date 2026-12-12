import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deletePanel, getDashboard, getPanelDashboardId, updatePanel } from "@/lib/metadata/dashboard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import type { User } from "@/lib/auth/store";
import { assertCanReadPanels, assertDashboardEditAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

type Params = ParamsProps<IdParams>;

async function requirePanelDashboardAccess(user: User, panelId: string, changesQuery: boolean) {
  const dashboardId = await getPanelDashboardId(panelId);
  if (!dashboardId) throw new Error("Panel not found");
  const dash = await getDashboard(dashboardId);
  const panel = dash?.panels.find((p) => p.id === panelId);
  if (!dash || !panel) throw new Error("Panel not found");
  await assertDashboardEditAccess(user, dash);
  if (changesQuery) await assertCanReadPanels(user, [panel]);
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const body = z
      .object({
        spec: blockSpecSchema.optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        w: z.number().optional(),
        h: z.number().optional(),
      })
      .parse(await req.json());
    await requirePanelDashboardAccess(user, id, body.spec !== undefined);
    if (body.spec) await permission.connections(body.spec.query.connections);
    await updatePanel(id, { spec: body.spec, x: body.x, y: body.y, w: body.w, h: body.h });
    return ok({ updated: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    await requirePanelDashboardAccess(user, id, true);
    await deletePanel(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
