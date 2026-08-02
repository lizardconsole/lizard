import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addPanel, getDashboard } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireEditor } from "@/lib/auth/session";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireEditor();
    const { id } = await params;
    const dash = getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    const body = z
      .object({
        spec: blockSpecSchema,
        pos: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
      })
      .parse(await req.json());
    const maxY = dash.panels.reduce((m, p) => Math.max(m, p.y + p.h), 0);
    const panel = addPanel(id, body.spec, body.pos ?? { x: 0, y: maxY, w: 6, h: 8 });
    return ok(panel, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
