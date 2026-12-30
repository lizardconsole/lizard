import type { DashboardExport, PanelExport } from "@/lib/dashboard-export";
import type { DashboardVariable } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { v7 } from "@/lib/uuid";
import { logAudit } from "@/lib/metadata/audit";
import { dashboardExport, getDashboard, panelsFromExport, saveDashboardContent } from "@/lib/metadata/dashboard";
import { dashboardExportSchema, rowsFromExport } from "@/lib/dashboard-export";
import { assertCanReadPanels } from "@/lib/auth/session";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { dashboardBus } from "@/lib/dashboard-bus";

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  await permission.dashboard(dashboard, "edit");
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  return await dashboardExport(dash);
});

const getBody = createBody(dashboardExportSchema);

export const PUT = handler(getBody, getRouteParams, async function PUT(_req, body, { dashboard }) {
  const user = await permission.dashboard(dashboard, "edit");
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  const incoming = body as unknown as DashboardExport;

  const panels = await panelsFromExport<PanelExport>(incoming.panels);
  const variables = incoming.variables as DashboardVariable[];
  await assertCanReadPanels(user, dash.panels);
  await permission.dashboard.variables(user, "write", variables);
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
  dashboardBus.publish(dashboard, { type: "dashboard" });
  logAudit({ actor: actorOf(user), action: "dashboard_edited", sql: incoming.name });
  return { saved: true };
});
