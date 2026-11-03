import { cookies } from "next/headers";
import type { User, Access } from "@/lib/auth/store";
import {
  getSessionUser,
  canRead,
  canWrite,
  getUserById,
  readableConnectionIds,
  isTeamMember,
  isTeamManager,
  isTeamEditor,
  listTeamsForUser,
  listTeamRolesForUser,
} from "@/lib/auth/store";
import { getConnection } from "@/lib/metadata/store";
import type { Dashboard } from "@/lib/types";

export const SESSION_COOKIE = "lizard_session";

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export async function currentUser(): Promise<User | null> {
  const store = await cookies();
  return getSessionUser(store.get(SESSION_COOKIE)?.value);
}

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) throw new AuthError("Not authenticated", 401);
  return user;
}

export async function requireAdmin(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "admin") throw new AuthError("Admin access required", 403);
  return user;
}

export async function requireAnyTeamEditor(): Promise<User> {
  const user = await requireUser();
  if (user.role === "admin") return user;
  if (!(await listTeamRolesForUser(user.id)).some((t) => t.role === "editor" || t.role === "manager")) {
    throw new AuthError("Editor access required", 403);
  }
  return user;
}

export async function requireAnyTeamManager(): Promise<User> {
  const user = await requireUser();
  if (user.role === "admin") return user;
  if (!(await listTeamRolesForUser(user.id)).some((t) => t.role === "manager")) {
    throw new AuthError("Manager access required", 403);
  }
  return user;
}

export async function requireTeamManager(teamId: string): Promise<User> {
  const user = await requireUser();
  if (user.role !== "admin" && !(await isTeamManager(teamId, user.id))) {
    throw new AuthError("You do not manage this team", 403);
  }
  return user;
}

export async function requireConnectionAccess(idOrName: string, level: Access = "read"): Promise<User> {
  const user = await requireUser();
  const conn = await getConnection(idOrName);
  if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
  const ok = level === "write" ? await canWrite(user, conn.id) : await canRead(user, conn.id);
  if (!ok) throw new AuthError(`You do not have ${level} access to "${idOrName}"`, 403);
  return user;
}

export async function assertGrantable(user: User, connectionId: string, access: Access | null): Promise<void> {
  if (user.role === "admin" || access === null) return;
  const ok = access === "write" ? await canWrite(user, connectionId) : await canRead(user, connectionId);
  if (!ok) throw new AuthError(`You cannot grant ${access} access that you do not have yourself`, 403);
}

export async function requireAllReadable(connectionNames: string[]): Promise<User> {
  const user = await requireUser();
  for (const name of connectionNames) {
    const conn = await getConnection(name);
    if (!conn) throw new AuthError(`Unknown connection: ${name}`, 404);
    if (!(await canRead(user, conn.id))) throw new AuthError(`You do not have read access to "${name}"`, 403);
  }
  return user;
}

export async function assertOwnTeams(user: User, teamIds: string[]): Promise<void> {
  if (user.role === "admin" || teamIds.length === 0) return;
  const mine = new Set((await listTeamsForUser(user.id)).map((t) => t.id));
  for (const id of teamIds) {
    if (!mine.has(id)) throw new AuthError(`You are not a member of team ${id}`, 403);
  }
}

async function anyTeam(teamIds: string[], check: (teamId: string) => Promise<boolean>): Promise<boolean> {
  for (const teamId of teamIds) {
    if (await check(teamId)) return true;
  }
  return false;
}

export async function canAccessDashboard(user: User, dashboard: Pick<Dashboard, "ownerId" | "shared" | "teamIds">): Promise<boolean> {
  if (dashboard.shared || dashboard.ownerId === user.id || user.role === "admin") return true;
  return anyTeam(dashboard.teamIds, (teamId) => isTeamMember(teamId, user.id));
}

export async function assertDashboardEditAccess(user: User, dashboard: Pick<Dashboard, "ownerId" | "teamIds">): Promise<void> {
  if (user.role === "admin" || dashboard.ownerId === user.id) return;
  if (!(await anyTeam(dashboard.teamIds, (teamId) => isTeamEditor(teamId, user.id)))) {
    throw new AuthError("You do not have edit access to this dashboard", 403);
  }
}

interface PanelQuery {
  connections: string[];
}

interface PanelSpecLike {
  query: PanelQuery;
}

interface PanelLike {
  spec: PanelSpecLike;
}

async function canReadPanel(user: User, panels: PanelLike[]): Promise<(panel: PanelLike) => boolean> {
  const readable = await readableConnectionIds(user);
  if (readable === "all") return () => true;
  const names = [...new Set(panels.flatMap((p) => p.spec.query.connections))];
  const idByName = new Map(await Promise.all(names.map(async (name) => [name, (await getConnection(name))?.id] as const)));
  return (panel) =>
    panel.spec.query.connections.every((name) => {
      const id = idByName.get(name);
      return !!id && readable.has(id);
    });
}

export async function filterReadablePanels(user: User, dashboard: Dashboard): Promise<Dashboard> {
  return { ...dashboard, panels: dashboard.panels.filter(await canReadPanel(user, dashboard.panels)) };
}

export async function assertDashboardHasReadablePanel(user: User, dashboard: Dashboard): Promise<void> {
  if (user.role === "admin" || dashboard.ownerId === user.id || dashboard.panels.length === 0) return;
  if (!dashboard.panels.some(await canReadPanel(user, dashboard.panels))) {
    throw new AuthError("You do not have access to this dashboard", 403);
  }
}

export async function filterReadable<T extends PanelLike>(user: User, items: T[]): Promise<T[]> {
  return items.filter(await canReadPanel(user, items));
}

export async function filterReadableExport<T extends { panels: PanelLike[] }>(user: User, snapshot: T): Promise<T> {
  return { ...snapshot, panels: snapshot.panels.filter(await canReadPanel(user, snapshot.panels)) };
}

export { getUserById };
