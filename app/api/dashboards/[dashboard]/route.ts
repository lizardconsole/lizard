import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { dashboardPatchSchema } from "@/lib/schemas/dashboard";
import { logAudit } from "@/lib/metadata/audit";
import { deleteDashboard, getDashboard, listPinnedDashboardIds } from "@/lib/metadata/dashboard";
import { getUserById, lockedPanelIds } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { toDashboardView } from "@/lib/dashboard-view";
import { editDashboard } from "../save";

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  const user = await permission.dashboard(dashboard);
  const d = await getDashboard(dashboard);
  abort.assert(d, "Dashboard not found");
  const owner = d.ownerId ? await getUserById(d.ownerId) : null;
  const permissionsFor = await permission.dashboard.checker(user);
  return toDashboardView(d, {
    owner: owner && { id: owner.id, name: owner.name, email: owner.email },
    permissions: permissionsFor(d),
    pinned: (await listPinnedDashboardIds(user.id)).has(dashboard),
    lockedPanelIds: await lockedPanelIds(user, d.panels),
  });
});

const getBody = createBody(dashboardPatchSchema);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { dashboard }) {
  const user = await permission.dashboard(dashboard, "edit");
  await editDashboard(user, dashboard, body);
  return { updated: true };
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { dashboard }) {
  const user = await permission.dashboard(dashboard, "manage");
  const existing = await getDashboard(dashboard);
  abort.assert(existing, "Dashboard not found");
  await deleteDashboard(dashboard);
  logAudit({ actor: user.id, action: "dashboard_deleted", sql: existing.name });
  return { deleted: true };
});
