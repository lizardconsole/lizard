import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { logAudit } from "@/lib/metadata/audit";
import { addDashboard } from "@/lib/metadata/dashboard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { permission } from "@/lib/auth/permission";
import { resolveDashboardAudience } from "@/lib/auth/session";
import { SAVED_RESULT_PANEL_HEIGHT, SAVED_RESULT_PANEL_WIDTH } from "@/config";
import { v7 } from "@/lib/uuid";

const bodySchema = z.object({
  name: z.string().min(1),
  title: z.string(),
  connections: z.array(z.string()).min(1),
  spec: blockSpecSchema,
  shared: z.boolean().optional(),
  teams: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await permission.anyTeam("editor");
    const body = bodySchema.parse(await req.json());
    await permission.connections(body.connections);

    const dashboard = await addDashboard({
      name: body.name,
      ownerId: user.id,
      ...(await resolveDashboardAudience(user, body)),
      tags: body.tags ?? [],
      options: {},
      panels: [
        {
          id: v7(),
          title: body.title,
          connections: body.connections,
          spec: body.spec,
          x: 0,
          y: 0,
          w: SAVED_RESULT_PANEL_WIDTH,
          h: SAVED_RESULT_PANEL_HEIGHT,
        },
      ],
    });
    logAudit({ actor: user.id, action: "dashboard_created", sql: dashboard.name });
    return ok({ id: dashboard.id }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
