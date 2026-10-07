import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, addPanel, getDashboard } from "@/lib/metadata/store";
import { v7 } from "@/lib/uuid";
import { AuthError, requireAnyTeamEditor, filterReadablePanels, canAccessDashboard, assertOwnTeams } from "@/lib/auth/session";

const bodySchema = z.object({
  name: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
  shared: z.boolean().optional(),
  teamIds: z.array(z.string()).optional(),
  layout: z.enum(["grid", "solo"]).optional(),
});

export async function POST(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await requireAnyTeamEditor();
    const { id } = await params;
    const raw = await getDashboard(id);
    if (!raw) return fail(new Error("Page not found"));
    if (!(await canAccessDashboard(user, raw))) throw new AuthError("You do not have access to this dashboard", 403);
    const source = await filterReadablePanels(user, raw);

    const body = bodySchema.parse(await req.json().catch(() => ({})));
    const teamIds = body.teamIds ?? source.teamIds;
    await assertOwnTeams(user, teamIds);
    const panelIdMap = new Map(source.panels.map((panel) => [panel.id, v7()]));
    const rows = (source.options.rows ?? []).map((row) => ({
      ...row,
      id: v7(),
      panelIds: row.panelIds.flatMap((panelId) => panelIdMap.get(panelId) ?? []),
    }));
    const copy = await addDashboard({
      name: body.name?.trim() || `${source.name} (copy)`,
      ownerId: user.id,
      refreshSeconds: source.refreshSeconds,
      shared: body.shared ?? source.shared,
      tags: body.tags ?? source.tags,
      teamIds,
      variables: source.variables,
      options: { ...source.options, rows, layout: body.layout ?? source.options.layout ?? "grid" },
    });
    for (const panel of source.panels) {
      await addPanel(panelIdMap.get(panel.id) ?? v7(), copy.id, panel.spec, { x: panel.x, y: panel.y, w: panel.w, h: panel.h });
    }
    return ok({ id: copy.id }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
