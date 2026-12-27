import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { dashboardPatchSchema } from "@/lib/schemas/dashboard";
import { logAudit } from "@/lib/metadata/audit";
import { deleteDashboard, getDashboard, latestDashboardVersion, updateDashboard, listPinnedDashboardIds } from "@/lib/metadata/dashboard";
import {
  assertCanReadVariableConnections,
  assertDashboardAccess,
  assertDashboardEditAccess,
  assertDashboardManageAccess,
  assertOwnershipRecipient,
  assertTeamsAssignable,
  dashboardPermissionChecker,
  getUserById,
  lockedPanelIds,
} from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { utcToIso } from "@/lib/timezone";

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  const user = await permission();
  const d = await getDashboard(dashboard);
  abort.assert(d, "Dashboard not found");
  await assertDashboardAccess(user, d);
  const owner = d.ownerId ? await getUserById(d.ownerId) : null;
  const permissionsFor = await dashboardPermissionChecker(user);
  const { canEdit, canManage } = permissionsFor(d);
  const latestVersion = await latestDashboardVersion(dashboard);
  return {
    ...d,
    createdAt: utcToIso(d.createdAt),
    pinned: (await listPinnedDashboardIds(user.id)).has(dashboard),
    canEdit,
    canManage,
    versionId: latestVersion?.id ?? null,
    lockedPanelIds: await lockedPanelIds(user, d.panels),
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
  };
});

const getBody = createBody(dashboardPatchSchema);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { dashboard }) {
  const user = await permission();
  const existing = await getDashboard(dashboard);
  abort.assert(existing, "Dashboard not found");
  await assertDashboardEditAccess(user, existing);
  if (body.variables) {
    const savedVars = new Map(existing.variables.map((v) => [v.name, v]));
    const changedVars = body.variables.filter((v) => {
      const before = savedVars.get(v.name);
      return !before || JSON.stringify(before) !== JSON.stringify(v);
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
  if (audienceChanged) await assertDashboardManageAccess(user, existing, "change who can see it");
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
  const user = await permission();
  const existing = await getDashboard(dashboard);
  abort.assert(existing, "Dashboard not found");
  await assertDashboardManageAccess(user, existing, "delete it");
  await deleteDashboard(dashboard);
  logAudit({ actor: user.id, action: "dashboard_deleted", sql: existing.name });
  return { deleted: true };
});
