import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, addPanel, getDashboard, updateDashboard } from "@/lib/metadata/store";
import { AuthError, requireEditor, filterReadablePanels, canAccessDashboard, assertOwnTeams } from "@/lib/auth/session";

// "Save as": copy a page, its blocks, and its layout under a new name. The
// copy belongs to whoever made it, not to the original's owner — it's a new
// page that happens to start from an existing one.
//
// Variables and refresh carry over; pins do not, since a pin is per-user
// state about a specific page rather than part of the page itself.
// Name, tags and sharing are all worth deciding at copy time — a copy usually
// exists to become something slightly different. Anything omitted inherits
// from the source.
const bodySchema = z.object({
  name: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
  shared: z.boolean().optional(),
  teamIds: z.array(z.string()).optional(),
  layout: z.enum(["grid", "solo"]).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireEditor();
    const { id } = await params;
    const raw = getDashboard(id);
    if (!raw) return fail(new Error("Page not found"));
    if (!canAccessDashboard(user, raw)) throw new AuthError("You do not have access to this dashboard", 403);
    const source = filterReadablePanels(user, raw);

    const body = bodySchema.parse(await req.json().catch(() => ({})));
    // Not just body.teamIds: a copy the duplicator now owns must not silently
    // inherit a team share they aren't themselves a member of.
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
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
