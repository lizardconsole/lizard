import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addPanel, getDashboard, updateDashboard } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireUser, requireAllReadable, assertDashboardEditAccess } from "@/lib/auth/session";

export async function POST(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    await assertDashboardEditAccess(user, dash);
    const body = z
      .object({
        id: z.uuid(),
        spec: blockSpecSchema,
        pos: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
      })
      .parse(await req.json());
    await requireAllReadable(body.spec.query.connections);
    const maxY = dash.panels.reduce((m, p) => Math.max(m, p.y + p.h), 0);
    const panel = await addPanel(body.id, id, body.spec, body.pos ?? { x: 0, y: maxY, w: 6, h: 8 });
    if (dash.options.layout === "solo" && dash.panels.length > 0) {
      await updateDashboard(id, { options: { layout: "grid" } });
    }
    return ok(panel, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
