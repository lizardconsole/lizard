import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getDashboard, updatePanelLayout } from "@/lib/metadata/dashboard";
import { assertCanReadPanels, assertDashboardEditAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const bodySchema = z.object({
  panels: z
    .array(
      z.object({
        id: z.uuid(),
        x: z.number().int().min(0),
        y: z.number().int().min(0),
        w: z.number().int().min(1).max(12),
        h: z.number().int().min(1),
      }),
    )
    .min(1),
});

export async function PATCH(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const { id } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    assertDashboardEditAccess(user, dash);
    const { panels } = bodySchema.parse(await req.json());
    const moved = new Set(panels.map((p) => p.id));
    await assertCanReadPanels(
      user,
      dash.panels.filter((p) => moved.has(p.id)),
    );
    await updatePanelLayout(id, panels);
    return ok({ updated: true });
  } catch (e) {
    return fail(e);
  }
}
