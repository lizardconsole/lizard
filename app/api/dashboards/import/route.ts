import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { logAudit } from "@/lib/metadata/audit";
import { importDashboard } from "@/lib/metadata/dashboard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { rowExportSchema } from "@/lib/dashboard-export";
import { dashboardVariablesSchema, datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { permission } from "@/lib/auth/permission";
import { resolveDashboardAudience } from "@/lib/auth/session";
import { variableConnections } from "@/lib/dashboard-variables";

const bodySchema = z.object({
  name: z.string().min(1),
  refreshSeconds: z.number().nullable().optional(),
  shared: z.boolean().optional(),
  teams: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  variables: dashboardVariablesSchema,
  rows: z.array(rowExportSchema).optional(),
  panels: z.array(
    z.object({
      spec: blockSpecSchema,
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      row: z.number().int().min(0).optional(),
    }),
  ),
});

export async function POST(req: Request) {
  try {
    const user = await permission.anyTeam("editor");
    const body = bodySchema.parse(await req.json());
    const connections = [
      ...new Set([...body.panels.flatMap((p) => p.spec.query.connections), ...body.variables.flatMap(variableConnections)]),
    ];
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
    logAudit({ actor: user.id, action: "dashboard_created", sql: dashboard.name });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
