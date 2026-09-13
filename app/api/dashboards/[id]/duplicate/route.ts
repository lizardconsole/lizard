import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, addPanel, getDashboard, updateDashboard } from "@/lib/metadata/store";
import {
  AuthError,
  requireAnyTeamEditor,
  filterReadablePanels,
  canAccessDashboard,
  assertOwnTeams,
} from "@/lib/auth/session";

const bodySchema = z.object({
  name: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
  shared: z.boolean().optional(),
  teamIds: z.array(z.string()).optional(),
  layout: z.enum(["grid", "solo"]).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAnyTeamEditor();
    const { id } = await params;
    const raw = getDashboard(id);
    if (!raw) return fail(new Error("Page not found"));
    if (!canAccessDashboard(user, raw)) throw new AuthError("You do not have access to this dashboard", 403);
    const source = filterReadablePanels(user, raw);

    const body = bodySchema.parse(await req.json().catch(() => ({})));
    const teamIds = body.teamIds ?? source.teamIds;
    await assertOwnTeams(user, teamIds);
    const copy = addDashboard({
      name: body.name?.trim() || `${source.name} (copy)`,
      ownerId: user.id,
      refreshSeconds: source.refreshSeconds,
      shared: body.shared ?? source.shared,
      tags: body.tags ?? source.tags,
      teamIds,
    });
    updateDashboard(copy.id, {
      variables: source.variables,
      options: { ...source.options, layout: body.layout ?? source.options.layout },
    });
    for (const panel of source.panels) {
      addPanel(copy.id, panel.spec, { x: panel.x, y: panel.y, w: panel.w, h: panel.h });
    }
    return ok({ id: copy.id }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
