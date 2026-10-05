import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deletePanel, getDashboard, getPanelDashboardId, updatePanel } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireUser, requireAllReadable, assertDashboardEditAccess } from "@/lib/auth/session";

type Params = ParamsProps<IdParams>;

async function requirePanelDashboardAccess(user: Awaited<ReturnType<typeof requireUser>>, panelId: string) {
  const dashboardId = await getPanelDashboardId(panelId);
  if (!dashboardId) throw new Error("Panel not found");
  const dash = await getDashboard(dashboardId);
  if (!dash) throw new Error("Panel not found");
  await assertDashboardEditAccess(user, dash);
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    await requirePanelDashboardAccess(user, id);
    const body = z
      .object({
        spec: blockSpecSchema.optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        w: z.number().optional(),
        h: z.number().optional(),
      })
      .parse(await req.json());
    if (body.spec) await requireAllReadable(body.spec.query.connections);
    await updatePanel(id, { spec: body.spec, x: body.x, y: body.y, w: body.w, h: body.h });
    return ok({ updated: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    await requirePanelDashboardAccess(user, id);
    await deletePanel(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
