import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deletePanel, getDashboard, getPanelDashboardId, updatePanel } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireUser, requireAllReadable, assertDashboardEditAccess } from "@/lib/auth/session";

type Params = { params: Promise<{ id: string }> };

async function requirePanelDashboardAccess(user: Awaited<ReturnType<typeof requireUser>>, panelId: string) {
  const dashboardId = getPanelDashboardId(panelId);
  if (!dashboardId) throw new Error("Panel not found");
  const dash = getDashboard(dashboardId);
  if (!dash) throw new Error("Panel not found");
  assertDashboardEditAccess(user, dash);
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    await requirePanelDashboardAccess(user, id);
    // Validated rather than cast: this writes straight into stored panel
    // JSON, so an unchecked body could persist a spec no renderer understands.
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
    updatePanel(id, body);
    return ok({ updated: true });
  } catch (e) {
    // Same as the create route: a rejected spec is a bad request, and naming
    // the field beats a bare 500.
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    await requirePanelDashboardAccess(user, id);
    deletePanel(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
