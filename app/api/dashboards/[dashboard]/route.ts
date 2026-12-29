import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { dashboardPatchSchema } from "@/lib/schemas/dashboard";
import { logAudit } from "@/lib/metadata/audit";
import { deleteDashboard, getDashboard, updateDashboard, listPinnedDashboardIds } from "@/lib/metadata/dashboard";
import {
  assertCanReadVariableConnections,
  assertOwnershipRecipient,
  assertTeamsAssignable,
  getUserById,
  lockedPanelIds,
} from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { toDashboardView } from "@/lib/dashboard-view";
import { isEqual } from "@/lib/is-equal";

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
  const existing = await getDashboard(dashboard);
  abort.assert(existing, "Dashboard not found");
  if (body.variables) {
    const savedVars = new Map(existing.variables.map((v) => [v.name, v]));
    const changedVars = body.variables.filter((v) => {
      const before = savedVars.get(v.name);
      return !before || !isEqual(before, v);
    });
    await assertCanReadVariableConnections(user, changedVars);
  }
  if (body.ownerId !== undefined && body.ownerId !== existing.ownerId) {
    if (!user.isAdmin) abort.forbidden("Only an admin can transfer a dashboard");
    await assertOwnershipRecipient(body.ownerId);
  }
  const nextShared = body.shared ?? existing.shared;
  const nextTeams = nextShared ? [] : (body.teams ?? existing.teams);
  const audienceChanged = nextShared !== existing.shared || [...nextTeams].sort().join(" ") !== [...existing.teams].sort().join(" ");
  if (audienceChanged) await permission.dashboard(dashboard, "manage");
  if (nextShared) {
    body.teams = [];
  } else if (body.teams) {
    const current = new Set(existing.teams);
    await assertTeamsAssignable(
      user,
      body.teams.filter((teamId) => !current.has(teamId)),
    );
  }
  await updateDashboard(dashboard, body, user.id);
  logAudit({ actor: user.id, action: "dashboard_edited", sql: body.name ?? existing.name });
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
