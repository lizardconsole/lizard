import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { importDashboard } from "@/lib/metadata/dashboard";
import { panelSchema } from "@/lib/schemas/block-spec";
import { rowExportSchema } from "@/lib/dashboard-export";
import { dashboardVariablesSchema, datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { resolveDashboardAudience } from "@/lib/auth/session";
import { variableConnections } from "@/lib/dashboard-variables";

const getBody = createBody(
  z.object({
    name: z.string().min(1),
    refreshSeconds: z.number().nullable().optional(),
    shared: z.boolean().optional(),
    teams: z.array(z.string()).optional(),
    tags: z.array(z.string()).optional(),
    showDatetime: z.boolean().optional(),
    datetimeDefault: datetimeRangeSchema.nullable().optional(),
    variables: dashboardVariablesSchema,
    rows: z.array(rowExportSchema).optional(),
    panels: z.array(panelSchema),
  }),
);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission.anyTeam("editor");
  const connections = [...new Set([...body.panels.flatMap((p) => p.connections), ...body.variables.flatMap(variableConnections)])];
  if (connections.length > 0) await permission.connections(connections);

  const dashboard = await importDashboard({
    name: body.name,
    ownerId: user.id,
    refreshSeconds: body.refreshSeconds ?? null,
    ...(await resolveDashboardAudience(user, body)),
    tags: body.tags,
    options: {
      showDatetime: body.showDatetime ?? false,
      ...(body.datetimeDefault !== undefined && { datetimeDefault: body.datetimeDefault }),
    },
    variables: body.variables,
    rows: body.rows,
    panels: body.panels,
  });
  logAudit({ actor: actorOf(user), action: "dashboard_created", sql: dashboard.name });
  return ok(dashboard, { status: 201 });
});
