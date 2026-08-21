// Request-side auth helpers used by API routes. Reads the session cookie,
// resolves the user, and enforces role / per-connection access. Throws
// AuthError (caught by lib/api `fail`) so routes stay one-liners.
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

// No global editor tier exists anymore — capability is per-connection
// (requireConnectionAccess) or per-dashboard (below). This is for the one
// remaining case that's neither: creating a *new* dashboard, before it has
// any teamIds to check against.
export async function requireAnyTeamEditor(): Promise<User> {
  const user = await requireUser();
  if (user.role === "admin") return user;
  if (!listTeamRolesForUser(user.id).some((t) => t.role === "editor" || t.role === "manager")) {
    throw new AuthError("Editor access required", 403);
  }
  return user;
}

// Day-to-day roster/grant changes for a team — a global admin, or a member
// of that specific team with the 'manager' role. Creating/renaming/deleting
// the team itself is a bigger action and stays behind requireAdmin.
export async function requireTeamManager(teamId: string): Promise<User> {
  const user = await requireUser();
  if (user.role !== "admin" && !isTeamManager(teamId, user.id)) {
    throw new AuthError("You do not manage this team", 403);
  }
  return user;
}

// Resolve a connection (by id *or* name — getConnection takes either) and
// assert the actor may read/write it.
export async function requireConnectionAccess(idOrName: string, level: Access = "read"): Promise<User> {
  const user = await requireUser();
  const conn = getConnection(idOrName);
  if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
  const ok = level === "write" ? canWrite(user, conn.id) : canRead(user, conn.id);
  if (!ok) throw new AuthError(`You do not have ${level} access to "${idOrName}"`, 403);
  return user;
}

// You may only hand out access you already hold. Managing a team is
// delegable (by an admin, or by another manager via the members route), and
// effective access is the union over every team you belong to — so without
// this, managing any team was a self-service grant of write on the entire
// fleet: grant it to a team you manage, and you're a member of that team.
// Revoking is exempt: it only ever reduces access.
export function assertGrantable(user: User, connectionId: string, access: Access | null): void {
  if (user.role === "admin" || access === null) return;
  const ok = access === "write" ? canWrite(user, connectionId) : canRead(user, connectionId);
  if (!ok) throw new AuthError(`You cannot grant ${access} access that you do not have yourself`, 403);
}

// For federated/multi-connection requests: every named connection must be readable.
export async function requireAllReadable(connectionNames: string[]): Promise<User> {
  const user = await requireUser();
  for (const name of connectionNames) {
    const conn = getConnection(name);
    if (!conn) throw new AuthError(`Unknown connection: ${name}`, 404);
    if (!canRead(user, conn.id)) throw new AuthError(`You do not have read access to "${name}"`, 403);
  }
  return user;
}

// A dashboard's teamIds is a write only its own members should be able to
// make — otherwise anyone with editor access could share a private
// dashboard into a team they have no relationship to. The Teams picker only
// ever offers the caller's own teams (GET /api/teams?mine=1), but that's a
// UI restriction; this is what actually enforces it server-side.
export async function assertOwnTeams(user: User, teamIds: string[]): Promise<void> {
  if (user.role === "admin" || teamIds.length === 0) return;
  const mine = new Set(listTeamsForUser(user.id).map((t) => t.id));
  for (const id of teamIds) {
    if (!mine.has(id)) throw new AuthError(`You are not a member of team ${id}`, 403);
  }
}

// Mirrors listDashboards' visibility rule (lib/metadata/store.ts) so every
// by-ID route agrees with the list page on who may see/touch a dashboard:
// shared dashboards are open to everyone, private ones to their owner or an
// admin, and team-shared ones to any member of any of their teamIds.
export function canAccessDashboard(user: User, dashboard: Pick<Dashboard, "ownerId" | "shared" | "teamIds">): boolean {
  if (dashboard.shared || dashboard.ownerId === user.id || user.role === "admin") return true;
  return dashboard.teamIds.some((teamId) => isTeamMember(teamId, user.id));
}

// Edit-capable version of canAccessDashboard, replacing the old requireEditor
// + canAccessDashboard pair: the owner or an admin may always edit; anyone
// else needs editor/manager on at least one of the dashboard's own teams —
// merely being a (reader) member of a team it's shared with is enough to
// view it, not to change it.
export function assertDashboardEditAccess(user: User, dashboard: Pick<Dashboard, "ownerId" | "teamIds">): void {
  if (user.role === "admin" || dashboard.ownerId === user.id) return;
  if (!dashboard.teamIds.some((teamId) => isTeamEditor(teamId, user.id))) {
    throw new AuthError("You do not have edit access to this dashboard", 403);
  }
}

// Dashboard reads aren't gated by role (any authenticated user can list/view
// dashboards), but a panel's SQL/connection names shouldn't leak to someone
// who can't read the connection it targets — the same per-connection check
// panel *refresh* already enforces (requireAllReadable, at /api/query time)
// has to apply at dashboard *read* time too, or listing/opening a dashboard
// is an end-run around it.
//
// Structural on purpose: the same rule has to cover both a live Panel and a
// version snapshot's export shape (which carries a spec but no panel id), and
// every read path that returns either one must run it — see canReadPanel's
// callers. A snapshot leaking through the history endpoint is the same
// disclosure as an unfiltered dashboard read.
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

// The version-history counterpart. Restore deliberately does NOT filter: it
// rewrites the dashboard from the snapshot, so dropping panels the restorer
// can't see would delete other people's work rather than merely hide it.
export function filterReadableExport<T extends { panels: { spec: { query: { connections: string[] } } }[] }>(
  user: User,
  snapshot: T,
): T {
  return { ...snapshot, panels: snapshot.panels.filter(canReadPanel(user)) };
}

export { getUserById };
