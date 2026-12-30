import type { ConnectionConfig, Dashboard } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { permission, type DashboardAccess } from "@/lib/auth/permission";
import { abort } from "@/lib/handler";
import { getDashboard } from "@/lib/metadata/dashboard";
import { getConnections } from "@/lib/metadata/store";

export function requireEditorApp(user: User): void {
  if (user.app?.role !== "reader") return;
  abort.forbidden("This app has the reader role, so it can't change any dashboard. Its owner can make it an editor in Settings → Apps");
}

export async function requireDashboard(user: User, id: string, access: DashboardAccess = "view"): Promise<Dashboard> {
  if (access !== "view") requireEditorApp(user);
  if (!(await permission.can.dashboard(user, id, access))) abort.forbidden(`This app does not have ${access} access to this dashboard`);
  const dashboard = await getDashboard(id);
  abort.assert(dashboard, "Dashboard not found");
  return dashboard;
}

export async function requireConnections(user: User, idsOrNames: string[]): Promise<ConnectionConfig[]> {
  const found = await getConnections(idsOrNames);
  return Promise.all(
    found.map(async (conn, i) => {
      if (!conn || conn.disabled) abort.notFound(`Unknown connection: ${idsOrNames[i]}`);
      if (!(await permission.can.read(user, conn.id))) abort.forbidden(`This app does not have access to "${conn.name}"`);
      return conn;
    }),
  );
}
