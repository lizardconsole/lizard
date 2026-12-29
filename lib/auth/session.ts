import { cookies, headers } from "next/headers";
import type { User } from "@/lib/auth/store";
import { getAppUser, parseAppCredentials } from "@/lib/auth/apps";
import { getSessionUser, getTeamById, getUserById, listTeamRolesForUser, listTeamsForUser, readableConnectionIds } from "@/lib/auth/store";
import { ADMIN_TEAM } from "./admin-team";
import { getConnection } from "@/lib/metadata/store";
import type { Dashboard, DashboardVariable } from "@/lib/types";
import { variableConnections } from "@/lib/dashboard-variables";

export const SESSION_COOKIE = "lizard_session";

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export type AuthType = "session" | "app";

async function sessionUser(): Promise<User | null> {
  const store = await cookies();
  return getSessionUser(store.get(SESSION_COOKIE)?.value);
}

export async function currentUser(type?: AuthType): Promise<User | null> {
  if (type === "session") return sessionUser();
  const credentials = parseAppCredentials((await headers()).get("authorization"));
  if (credentials) return getAppUser(credentials);
  return type === "app" ? null : sessionUser();
}

export async function assertTeamsAssignable(user: User, teams: string[]): Promise<void> {
  if (teams.length === 0) return;
  const admin = (await Promise.all(teams.map((id) => getTeamById(id)))).some((t) => t?.name === ADMIN_TEAM);
  if (admin) throw new AuthError(`The "${ADMIN_TEAM}" team cannot be used to share a dashboard`, 400);
  if (user.isAdmin) return;
  const mine = new Set((await listTeamRolesForUser(user.id)).map((t) => t.id));
  if (!teams.every((id) => mine.has(id))) throw new AuthError("You can only share a dashboard with teams you belong to", 403);
}

export interface DashboardAudience {
  shared: boolean;
  teams: string[];
}

export interface DashboardAudienceInput {
  shared?: boolean | undefined;
  teams?: string[] | undefined;
}

export async function resolveDashboardAudience(user: User, input: DashboardAudienceInput): Promise<DashboardAudience> {
  if (input.shared) return { shared: true, teams: [] };
  const teams = input.teams ?? (await listTeamsForUser(user.id)).filter((t) => t.name !== ADMIN_TEAM).map((t) => t.id);
  await assertTeamsAssignable(user, teams);
  return { shared: false, teams };
}

export async function assertOwnershipRecipient(userId: string): Promise<User> {
  const recipient = await getUserById(userId);
  if (!recipient) throw new AuthError("The new owner doesn't exist", 400);
  if (recipient.disabled) throw new AuthError("The new owner's account is disabled", 400);
  if (recipient.isAdmin) return recipient;
  if (!(await listTeamRolesForUser(recipient.id)).some((t) => t.role !== "reader")) {
    throw new AuthError("The new owner needs the editor role on at least one team", 400);
  }
  return recipient;
}

interface PanelLike {
  connections: string[];
}

async function canReadPanel(user: User): Promise<(panel: PanelLike) => boolean> {
  const readable = await readableConnectionIds(user);
  if (readable === "all") return () => true;
  return (panel) => panel.connections.length > 0 && panel.connections.every((id) => readable.has(id));
}

export async function assertCanReadPanels(user: User, panels: PanelLike[]): Promise<void> {
  if (!panels.every(await canReadPanel(user))) {
    throw new AuthError("This dashboard has panels on connections you can't read", 403);
  }
}

export async function filterReadablePanels(user: User, dashboard: Dashboard): Promise<Dashboard> {
  return { ...dashboard, panels: dashboard.panels.filter(await canReadPanel(user)) };
}

export async function assertCanReadVariableConnections(user: User, variables: DashboardVariable[]): Promise<void> {
  const names = [...new Set(variables.flatMap(variableConnections))];
  if (names.length === 0) return;
  const readable = await readableConnectionIds(user);
  if (readable === "all") return;
  for (const name of names) {
    const connection = await getConnection(name);
    if (!connection || !readable.has(connection.id)) {
      throw new AuthError("This dashboard has variables on connections you can't read", 403);
    }
  }
}

export async function lockedPanelIds<T extends PanelLike & { id: string }>(user: User, panels: T[]): Promise<string[]> {
  const readable = await canReadPanel(user);
  return panels.filter((p) => !readable(p)).map((p) => p.id);
}

export async function filterReadable<T extends PanelLike>(user: User, items: T[]): Promise<T[]> {
  return items.filter(await canReadPanel(user));
}

export { getUserById };
