import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { dashboardPatchSchema } from "@/lib/schemas/dashboard";
import { logAudit } from "@/lib/metadata/audit";
import { deleteDashboard, getDashboard, latestDashboardVersion, updateDashboard, listPinnedDashboardIds } from "@/lib/metadata/dashboard";
import {
  AuthError,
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

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardAccess(user, d);
    const owner = d.ownerId ? await getUserById(d.ownerId) : null;
    const permissionsFor = await dashboardPermissionChecker(user);
    const { canEdit, canManage } = permissionsFor(d);
    const latestVersion = await latestDashboardVersion(id);
    return ok({
      ...d,
      createdAt: utcToIso(d.createdAt),
      pinned: (await listPinnedDashboardIds(user.id)).has(id),
      canEdit,
      canManage,
      versionId: latestVersion?.id ?? null,
      lockedPanelIds: await lockedPanelIds(user, d.panels),
      ownerName: owner?.name ?? null,
      ownerEmail: owner?.email ?? null,
    });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const existing = await getDashboard(id);
    if (!existing) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardEditAccess(user, existing);
    const body = dashboardPatchSchema.parse(await req.json());
    if (body.variables) {
      const savedVars = new Map(existing.variables.map((v) => [v.name, v]));
      const changedVars = body.variables.filter((v) => {
        const before = savedVars.get(v.name);
        return !before || JSON.stringify(before) !== JSON.stringify(v);
      });
      await assertCanReadVariableConnections(user, changedVars);
    }
    if (body.ownerId !== undefined && body.ownerId !== existing.ownerId) {
      if (!user.isAdmin) throw new AuthError("Only an admin can transfer a dashboard", 403);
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
    await updateDashboard(id, body, user.id);
    logAudit({ actor: user.id, action: "dashboard_edited", sql: body.name ?? existing.name });
    return ok({ updated: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const existing = await getDashboard(id);
    if (!existing) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardManageAccess(user, existing, "delete it");
    await deleteDashboard(id);
    logAudit({ actor: user.id, action: "dashboard_deleted", sql: existing.name });
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
