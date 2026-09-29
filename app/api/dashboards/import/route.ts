import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { importDashboard } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { rowExportSchema } from "@/lib/dashboard-export";
import { dashboardVariableSchema, datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { requireAnyTeamEditor, assertOwnTeams, requireAllReadable } from "@/lib/auth/session";
import { variableConnections } from "@/lib/dashboard-variables";

const bodySchema = z.object({
  name: z.string().min(1),
  refreshSeconds: z.number().nullable().optional(),
  shared: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  teamIds: z.array(z.string()).optional(),
  layout: z.enum(["grid", "solo"]).optional(),
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  variables: z.array(dashboardVariableSchema),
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
    const user = await requireAnyTeamEditor();
    const body = bodySchema.parse(await req.json());
    await assertOwnTeams(user, body.teamIds ?? []);
    const connections = [
      ...new Set([...body.panels.flatMap((p) => p.spec.query.connections), ...body.variables.flatMap(variableConnections)]),
    ];
    if (connections.length > 0) await requireAllReadable(connections);

    const dashboard = await importDashboard({
      name: body.name,
      ownerId: user.id,
      refreshSeconds: body.refreshSeconds ?? null,
      shared: body.shared,
      tags: body.tags,
      teamIds: body.teamIds,
      options: {
        layout: body.layout ?? (body.panels.length === 1 ? "solo" : "grid"),
        showDatetime: body.showDatetime ?? false,
        ...(body.datetimeDefault !== undefined && { datetimeDefault: body.datetimeDefault }),
      },
      variables: body.variables,
      rows: body.rows,
      panels: body.panels,
    });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
