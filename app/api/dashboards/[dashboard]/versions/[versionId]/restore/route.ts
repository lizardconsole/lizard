import { z } from "zod";
import { abort, createParams, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { getDashboard, getDashboardVersion, restoreDashboardVersion } from "@/lib/metadata/dashboard";
import { assertCanReadPanels } from "@/lib/auth/session";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { dashboardBus } from "@/lib/dashboard-bus";

const getRouteParams = createParams({ dashboard: z.string(), versionId: z.coerce.number().int() });

export const POST = handler(getRouteParams, async function POST(_req, { dashboard, versionId }) {
  const user = await permission.dashboard(dashboard, "edit");
  const d = await getDashboard(dashboard);
  abort.assert(d, "Dashboard not found");
  const version = await getDashboardVersion(dashboard, versionId);
  abort.assert(version, "Version not found");
  if (version.snapshot.panels.some((p) => !Array.isArray(p.connections))) {
    abort.badRequest("This version was saved by an older Lizard and can't be restored");
  }
  await assertCanReadPanels(user, [...d.panels, ...version.snapshot.panels]);
  await permission.dashboard.variables(user, "write", version.snapshot.variables);
  const restored = await restoreDashboardVersion(dashboard, versionId, user.id);
  if (!restored) abort.notFound("Version not found");
  dashboardBus.publish(dashboard, { type: "dashboard" });
  logAudit({ actor: actorOf(user), action: "dashboard_edited", sql: `${version.snapshot.name} (restored version ${versionId})` });
  return { restored: true };
});
