import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { addDashboard } from "@/lib/metadata/dashboard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { resolveDashboardAudience } from "@/lib/auth/session";
import { SAVED_RESULT_PANEL_HEIGHT, SAVED_RESULT_PANEL_WIDTH } from "@/config";
import { v7 } from "@/lib/uuid";

const getBody = createBody(
  z.object({
    name: z.string().min(1),
    title: z.string(),
    connections: z.array(z.string()).min(1),
    spec: blockSpecSchema,
    shared: z.boolean().optional(),
    teams: z.array(z.string()).optional(),
    tags: z.array(z.string()).optional(),
  }),
);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission.anyTeam("editor");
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
  logAudit({ actor: actorOf(user), action: "dashboard_created", sql: dashboard.name });
  return ok({ id: dashboard.id }, { status: 201 });
});
