import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, addPanel } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireAnyTeamEditor, requireAllReadable, assertOwnTeams } from "@/lib/auth/session";
import { SAVED_RESULT_PANEL_HEIGHT, SAVED_RESULT_PANEL_WIDTH } from "@/config";
import { v7 } from "@/lib/uuid";

const bodySchema = z.object({
  name: z.string().min(1),
  spec: blockSpecSchema,
  shared: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  teamIds: z.array(z.string()).optional(),
  layout: z.enum(["grid", "solo"]).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireAnyTeamEditor();
    const body = bodySchema.parse(await req.json());
    await requireAllReadable(body.spec.query.connections);
    await assertOwnTeams(user, body.teamIds ?? []);

    const dashboard = await addDashboard({
      name: body.name,
      ownerId: user.id,
      shared: body.shared ?? true,
      tags: body.tags ?? [],
      teamIds: body.teamIds ?? [],
      options: { layout: body.layout ?? "solo" },
    });
    await addPanel(v7(), dashboard.id, body.spec, {
      x: 0,
      y: 0,
      w: SAVED_RESULT_PANEL_WIDTH,
      h: SAVED_RESULT_PANEL_HEIGHT,
    });
    return ok({ id: dashboard.id }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
