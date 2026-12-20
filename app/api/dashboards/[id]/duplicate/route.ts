import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { logAudit } from "@/lib/metadata/audit";
import { addDashboard, getDashboard } from "@/lib/metadata/dashboard";
import { v7 } from "@/lib/uuid";
import {
  assertCanReadVariableConnections,
  assertDashboardAccess,
  filterReadablePanels,
  resolveDashboardAudience,
} from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const bodySchema = z.object({
  name: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
  shared: z.boolean().optional(),
  teams: z.array(z.string()).optional(),
});

export async function POST(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission.anyTeam("editor");
    const { id } = await params;
    const raw = await getDashboard(id);
    if (!raw) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardAccess(user, raw);
    await assertCanReadVariableConnections(user, raw.variables);
    const source = await filterReadablePanels(user, raw);

    const body = bodySchema.parse(await req.json().catch(() => ({})));
    const panelIdMap = new Map(source.panels.map((panel) => [panel.id, v7()]));
    const rows = (source.options.rows ?? []).map((row) => ({
      ...row,
      id: v7(),
      panelIds: row.panelIds.flatMap((panelId) => panelIdMap.get(panelId) ?? []),
    }));
    const copy = await addDashboard({
      name: body.name?.trim() || `${source.name} (copy)`,
      ownerId: user.id,
      refreshSeconds: source.refreshSeconds,
      ...(await resolveDashboardAudience(user, body)),
      tags: body.tags ?? source.tags,
      variables: source.variables,
      options: { ...source.options, rows },
      panels: source.panels.map((panel) => ({
        id: panelIdMap.get(panel.id) ?? v7(),
        title: panel.title,
        connections: panel.connections,
        spec: panel.spec,
        x: panel.x,
        y: panel.y,
        w: panel.w,
        h: panel.h,
      })),
    });
    logAudit({ actor: user.id, action: "dashboard_created", sql: copy.name });
    return ok({ id: copy.id }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
