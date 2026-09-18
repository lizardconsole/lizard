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
  if (!listTeamRolesForUser(user.id).some((t) => t.role === "editor" || t.role === "manager")) {
    throw new AuthError("Editor access required", 403);
  }
  return user;
}

export async function requireTeamManager(teamId: string): Promise<User> {
  const user = await requireUser();
  if (user.role !== "admin" && !isTeamManager(teamId, user.id)) {
    throw new AuthError("You do not manage this team", 403);
  }
  return user;
}

export async function requireConnectionAccess(idOrName: string, level: Access = "read"): Promise<User> {
  const user = await requireUser();
  const conn = getConnection(idOrName);
  if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
  const ok = level === "write" ? canWrite(user, conn.id) : canRead(user, conn.id);
  if (!ok) throw new AuthError(`You do not have ${level} access to "${idOrName}"`, 403);
  return user;
}

export function assertGrantable(user: User, connectionId: string, access: Access | null): void {
  if (user.role === "admin" || access === null) return;
  const ok = access === "write" ? canWrite(user, connectionId) : canRead(user, connectionId);
  if (!ok) throw new AuthError(`You cannot grant ${access} access that you do not have yourself`, 403);
}

export async function requireAllReadable(connectionNames: string[]): Promise<User> {
  const user = await requireUser();
  for (const name of connectionNames) {
    const conn = getConnection(name);
    if (!conn) throw new AuthError(`Unknown connection: ${name}`, 404);
    if (!canRead(user, conn.id)) throw new AuthError(`You do not have read access to "${name}"`, 403);
  }
  return user;
}

export async function assertOwnTeams(user: User, teamIds: string[]): Promise<void> {
  if (user.role === "admin" || teamIds.length === 0) return;
  const mine = new Set(listTeamsForUser(user.id).map((t) => t.id));
  for (const id of teamIds) {
    if (!mine.has(id)) throw new AuthError(`You are not a member of team ${id}`, 403);
  }
}

export function canAccessDashboard(user: User, dashboard: Pick<Dashboard, "ownerId" | "shared" | "teamIds">): boolean {
  if (dashboard.shared || dashboard.ownerId === user.id || user.role === "admin") return true;
  return dashboard.teamIds.some((teamId) => isTeamMember(teamId, user.id));
}

export function assertDashboardEditAccess(user: User, dashboard: Pick<Dashboard, "ownerId" | "teamIds">): void {
  if (user.role === "admin" || dashboard.ownerId === user.id) return;
  if (!dashboard.teamIds.some((teamId) => isTeamEditor(teamId, user.id))) {
    throw new AuthError("You do not have edit access to this dashboard", 403);
  }
}

function canReadPanel(user: User): (panel: { spec: { query: { connections: string[] } } }) => boolean {
  const readable = readableConnectionIds(user);
  if (readable === "all") return () => true;
  return (panel) =>
    panel.spec.query.connections.every((name) => {
      const conn = getConnection(name);
      return !!conn && readable.has(conn.id);
    });
}

export function filterReadablePanels(user: User, dashboard: Dashboard): Dashboard {
  return { ...dashboard, panels: dashboard.panels.filter(canReadPanel(user)) };
}

export function assertDashboardHasReadablePanel(user: User, dashboard: Dashboard): void {
  if (user.role === "admin" || dashboard.ownerId === user.id || dashboard.panels.length === 0) return;
  if (!dashboard.panels.some(canReadPanel(user))) {
    throw new AuthError("You do not have access to this dashboard", 403);
  }
}

export function filterReadableExport<T extends { panels: { spec: { query: { connections: string[] } } }[] }>(
  user: User,
  snapshot: T,
): T {
  return { ...snapshot, panels: snapshot.panels.filter(canReadPanel(user)) };
}

export { getUserById };
