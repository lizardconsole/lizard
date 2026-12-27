import type { DashboardExport, PanelExport } from "@/lib/dashboard-export";
import type { DashboardVariable } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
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

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  const user = await permission();
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  await assertDashboardAccess(user, dash);
  return await dashboardExport(dash);
});

const getBody = createBody(dashboardExportSchema);

export const PUT = handler(getBody, getRouteParams, async function PUT(_req, body, { dashboard }) {
  const user = await permission();
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  await assertDashboardEditAccess(user, dash);
  const incoming = body as unknown as DashboardExport;

  const panels = await panelsFromExport<PanelExport>(incoming.panels);
  const variables = incoming.variables as DashboardVariable[];
  await assertCanReadPanels(user, dash.panels);
  await assertCanReadVariableConnections(user, variables);
  await permission.connections([...new Set(panels.flatMap((p) => p.connections))]);

  const panelIds = panels.map(() => v7());
  await saveDashboardContent(
    dashboard,
    {
      name: incoming.name,
      refreshSeconds: incoming.refreshSeconds,
      variables,
      options: {
        showDatetime: incoming.showDatetime ?? false,
        datetimeDefault: incoming.datetimeDefault ?? null,
        rows: rowsFromExport(incoming.rows),
      },
      panels: panels.map((panel, i) => ({ ...panel, id: panelIds[i]! })),
    },
    user.id,
  );
  logAudit({ actor: user.id, action: "dashboard_edited", sql: incoming.name });
  return { saved: true };
});
