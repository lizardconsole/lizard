import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addPanel, getDashboard, updateDashboard } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { AuthError, requireEditor, requireAllReadable, canAccessDashboard } from "@/lib/auth/session";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireEditor();
    const { id } = await params;
    const dash = getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, dash)) throw new AuthError("You do not have access to this dashboard", 403);
    const body = z
      .object({
        spec: blockSpecSchema,
        pos: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
      })
      .parse(await req.json());
    await requireAllReadable(body.spec.query.connections);
    const maxY = dash.panels.reduce((m, p) => Math.max(m, p.y + p.h), 0);
    const panel = addPanel(id, body.spec, body.pos ?? { x: 0, y: maxY, w: 6, h: 8 });
    // A solo page stops being one the moment it has a second panel. Promoting
    // it here means the layout follows what the page is, instead of leaving
    // someone to find the setting that explains why their new panel is hidden.
    if (dash.options.layout === "solo" && dash.panels.length > 0) {
      updateDashboard(id, { options: { layout: "grid" } });
    }
    return ok(panel, { status: 201 });
  } catch (e) {
    // A rejected spec is a bad request, not a server fault — and saying which
    // field was rejected is the difference between "500" and a fixable message.
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
