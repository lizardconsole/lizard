import type { IdParams, ParamsProps } from "@/lib/types/route";
import type { DashboardExport, PanelExport } from "@/lib/dashboard-export";
import type { DashboardVariable } from "@/lib/types";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { v7 } from "@/lib/uuid";
import { logAudit } from "@/lib/metadata/audit";
import { dashboardExport, getDashboard, panelsFromExport, saveDashboardContent } from "@/lib/metadata/dashboard";
import { dashboardExportSchema, rowsFromExport } from "@/lib/dashboard-export";
import {
  assertCanReadPanels,
  assertCanReadVariableConnections,
  assertDashboardAccess,
  assertDashboardEditAccess,
} from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

export async function GET(_req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const { id } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardAccess(user, dash);
    return ok(await dashboardExport(dash));
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const { id } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardEditAccess(user, dash);
    const incoming = dashboardExportSchema.parse(await req.json()) as unknown as DashboardExport;

    const panels = await panelsFromExport<PanelExport>(incoming.panels);
    const variables = incoming.variables as DashboardVariable[];
    await assertCanReadPanels(user, dash.panels);
    await assertCanReadVariableConnections(user, variables);
    await permission.connections([...new Set(panels.flatMap((p) => p.connections))]);

    const panelIds = panels.map(() => v7());
    await saveDashboardContent(
      id,
      {
        name: incoming.name,
        refreshSeconds: incoming.refreshSeconds,
        variables,
        options: {
          showDatetime: incoming.showDatetime ?? false,
          datetimeDefault: incoming.datetimeDefault ?? null,
          rows: rowsFromExport(incoming, panelIds),
        },
        panels: panels.map(({ row: _row, ...panel }, i) => ({ ...panel, id: panelIds[i]! })),
      },
      user.id,
    );
    logAudit({ actor: user.id, action: "dashboard_edited", sql: incoming.name });
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
