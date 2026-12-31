import type { Dashboard, DashboardVariable } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import type { DashboardPatch, NewDashboard } from "@/lib/schemas/dashboard";
import { abort } from "@/lib/handler";
import { afterCommit } from "@/lib/metadata";
import { logAudit } from "@/lib/metadata/audit";
import {
  addDashboard,
  getDashboard,
  removeDashboardPanels,
  saveDashboardContent,
  saveDashboardPanels,
  updateDashboard,
  type AddDashboardInput,
  type DashboardContent,
  type PanelChange,
} from "@/lib/metadata/dashboard";
import { dashboardBus } from "@/lib/dashboard-bus";
import { toLivePanels } from "@/lib/dashboard-view";
import { assertCanReadPanels, assertOwnershipRecipient, assertTeamsAssignable, resolveDashboardAudience } from "@/lib/auth/session";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { isEqual } from "@/lib/is-equal";
import { isSamePanelQuery } from "@/lib/query-target";

async function assertCanWriteVariables(user: User, saved: DashboardVariable[], next: DashboardVariable[]): Promise<void> {
  const savedByName = new Map(saved.map((v) => [v.name, v]));
  const changed = next.filter((v) => {
    const before = savedByName.get(v.name);
    return !before || !isEqual(before, v);
  });
  await permission.dashboard.variables(user, "write", changed);
}

export async function createDashboard(user: User, input: NewDashboard): Promise<Dashboard> {
  const options: AddDashboardInput["options"] = { showDatetime: input.showDatetime ?? false };
  if (input.datetimeDefault !== undefined) options.datetimeDefault = input.datetimeDefault;
  const { shared, teams } = await resolveDashboardAudience(user, input);
  const dashboard = await addDashboard({
    name: input.name,
    ownerId: user.id,
    refreshSeconds: input.refreshSeconds ?? null,
    shared,
    teams,
    tags: input.tags ?? [],
    options,
  });
  logAudit({ actor: actorOf(user), action: "dashboard_created", sql: dashboard.name });
  return dashboard;
}

export async function editDashboard(user: User, id: string, patch: DashboardPatch): Promise<void> {
  const existing = await getDashboard(id);
  abort.assert(existing, "Dashboard not found");
  if (patch.variables) await assertCanWriteVariables(user, existing.variables, patch.variables);
  if (patch.ownerId !== undefined && patch.ownerId !== existing.ownerId) {
    if (!user.isAdmin) abort.forbidden("Only an admin can transfer a dashboard");
    await assertOwnershipRecipient(patch.ownerId);
  }
  const nextShared = patch.shared ?? existing.shared;
  const nextTeams = nextShared ? [] : (patch.teams ?? existing.teams);
  const audienceChanged = nextShared !== existing.shared || [...nextTeams].sort().join(" ") !== [...existing.teams].sort().join(" ");
  if (audienceChanged && !(await permission.can.dashboard(user, id, "manage"))) {
    abort.forbidden("You do not have manage access to this dashboard");
  }
  if (nextShared) {
    patch.teams = [];
  } else if (patch.teams) {
    const current = new Set(existing.teams);
    await assertTeamsAssignable(
      user,
      patch.teams.filter((teamId) => !current.has(teamId)),
    );
  }
  await updateDashboard(id, patch, user.id);
  afterCommit(() => dashboardBus.publish(id, { type: "dashboard" }));
  logAudit({ actor: actorOf(user), action: "dashboard_edited", sql: patch.name ?? existing.name });
}

export async function saveContent(id: string, content: DashboardContent): Promise<void> {
  const user = await permission.dashboard(id, "edit");
  const existing = await getDashboard(id);
  abort.assert(existing, "Dashboard not found");

  const incoming = new Map(content.panels.map((p) => [p.id, p]));
  const touched = existing.panels.filter((p) => {
    const next = incoming.get(p.id);
    return !next || !isSamePanelQuery(p, next);
  });
  await assertCanReadPanels(user, touched);
  const saved = new Map(existing.panels.map((p) => [p.id, p]));
  const newSpecs = content.panels.filter((p) => {
    const before = saved.get(p.id);
    return !before || !isSamePanelQuery(before, p);
  });
  await assertCanWriteVariables(user, existing.variables, content.variables ?? []);
  await permission.connections([...new Set(newSpecs.flatMap((p) => p.connections))]);

  await saveDashboardContent(id, content, user.id);
  const changed = content.panels.filter((p) => !isEqual({ ...p, dashboardId: id }, saved.get(p.id)));
  const removed = existing.panels.filter((p) => !incoming.has(p.id)).map((p) => p.id);
  dashboardBus.publish(id, { type: "panel", panels: toLivePanels(changed, content.variables ?? existing.variables), removed });
  logAudit({ actor: actorOf(user), action: "dashboard_edited", sql: content.name ?? existing.name });
}

export async function removePanels(user: User, { id, name, panels }: Dashboard, panelIds: string[]): Promise<void> {
  await assertCanReadPanels(
    user,
    panels.filter((p) => panelIds.includes(p.id)),
  );
  await removeDashboardPanels(id, panelIds, user.id);
  dashboardBus.publish(id, { type: "panel", panels: [], removed: panelIds });
  logAudit({ actor: actorOf(user), action: "dashboard_edited", sql: name });
}

export async function savePanels(user: User, id: string, changes: PanelChange[]): Promise<void> {
  const existing = await getDashboard(id);
  abort.assert(existing, "Dashboard not found");
  const requeried = new Set(changes.filter((c) => c.query).map((c) => c.id));
  await assertCanReadPanels(user, [
    ...existing.panels.filter((p) => requeried.has(p.id)),
    ...changes.flatMap(({ connections }) => (connections ? { connections } : [])),
  ]);

  const saved = await saveDashboardPanels(id, changes, user.id);
  dashboardBus.publish(id, { type: "panel", panels: toLivePanels(saved, existing.variables), removed: [] });
  logAudit({ actor: actorOf(user), action: "dashboard_edited", sql: existing.name });
}
