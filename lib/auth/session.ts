import { cookies } from "next/headers";
import type { User } from "@/lib/auth/store";
import { getSessionUser, getUserById, listTeamRolesForUser, readableConnectionIds } from "@/lib/auth/store";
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

export function canAccessDashboard(user: User, dashboard: Pick<Dashboard, "ownerId" | "shared">): boolean {
  return dashboard.shared || dashboard.ownerId === user.id || user.isAdmin;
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

export function assertDashboardEditAccess(user: User, dashboard: Pick<Dashboard, "ownerId">): void {
  if (user.isAdmin || dashboard.ownerId === user.id) return;
  throw new AuthError("Only the dashboard's owner or an admin can change it", 403);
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

export async function assertCanReadPanels(user: User, panels: PanelLike[]): Promise<void> {
  if (!panels.every(await canReadPanel(user, panels))) {
    throw new AuthError("This dashboard has panels on connections you can't read", 403);
  }
}

export async function filterReadablePanels(user: User, dashboard: Dashboard): Promise<Dashboard> {
  return { ...dashboard, panels: dashboard.panels.filter(await canReadPanel(user, dashboard.panels)) };
}

export async function assertDashboardHasReadablePanel(user: User, dashboard: Dashboard): Promise<void> {
  if (user.isAdmin || dashboard.ownerId === user.id || dashboard.panels.length === 0) return;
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
