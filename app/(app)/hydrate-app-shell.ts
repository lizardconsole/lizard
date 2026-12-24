import type { QueryClient } from "@tanstack/react-query";
import type { User } from "@/lib/auth/store";
import { listTeamRolesForUser } from "@/lib/auth/store";
import { permission } from "@/lib/auth/permission";
import { publicUser } from "@/lib/auth/public-user";
import { getUserPrefs } from "@/lib/metadata/prefs";
import { getConnectionOption, listConnectionOptions, toConnectionOption, type ListedConnection } from "@/lib/metadata/connection";
import { listDashboardsFor } from "@/lib/metadata/dashboard";
import { ME_QUERY_KEY, connectionListKey, dashboardListKey, userPrefKey } from "@/lib/query-keys";
import {
  DASHBOARDS_FILTER_PREF_KEY,
  SIDEBAR_CONNECTION_PREF_KEY,
  SIDEBAR_OPEN_PREF_KEY,
  SIDEBAR_PINS_OPEN_PREF_KEY,
} from "@/components/sidebar/pref-keys";
import { DEFAULT_PAGE_SIZE, DASHBOARD_MAX_PINNED } from "@/config";

const PINNED_PAGE = DASHBOARD_MAX_PINNED + 1;

export async function resolveSidebarConnectionSeed(
  rows: ListedConnection[],
  user: User,
  savedConnectionName: string,
): Promise<string> {
  if (!savedConnectionName) return "";
  if (rows.some((c) => c.name === savedConnectionName)) return savedConnectionName;
  const saved = await getConnectionOption(savedConnectionName);
  if (!saved || !(await permission.can.read(user, saved.id))) return "";
  rows.push({ ...saved, actorCanWrite: await permission.can.write(user, saved.id) });
  return savedConnectionName;
}

export async function hydrateAppShell(qc: QueryClient, user: User): Promise<void> {
  const { rows } = await listConnectionOptions({ user, q: undefined, tags: [], limit: DEFAULT_PAGE_SIZE });
  const [savedConnectionName = "", savedOpen = true, savedPinsOpen = true, dashboardsFilter = {}] = await getUserPrefs<
    [string, boolean, boolean, unknown]
  >(
    user.id,
    [SIDEBAR_CONNECTION_PREF_KEY, SIDEBAR_OPEN_PREF_KEY, SIDEBAR_PINS_OPEN_PREF_KEY, DASHBOARDS_FILTER_PREF_KEY],
  );
  const seedSavedConnection = await resolveSidebarConnectionSeed(rows, user, savedConnectionName);

  qc.setQueryData(ME_QUERY_KEY, { user: publicUser(user, await listTeamRolesForUser(user.id)) });
  qc.setQueryData(
    connectionListKey("", [], DEFAULT_PAGE_SIZE),
    rows.map((c) => toConnectionOption(c, c.actorCanWrite)),
  );
  qc.setQueryData(dashboardListKey("", PINNED_PAGE, true), await listDashboardsFor(user, { limit: PINNED_PAGE, pinnedOnly: true }));
  qc.setQueryData(userPrefKey(SIDEBAR_CONNECTION_PREF_KEY), seedSavedConnection);
  qc.setQueryData(userPrefKey(SIDEBAR_OPEN_PREF_KEY), savedOpen);
  qc.setQueryData(userPrefKey(SIDEBAR_PINS_OPEN_PREF_KEY), savedPinsOpen);
  qc.setQueryData(userPrefKey(DASHBOARDS_FILTER_PREF_KEY), dashboardsFilter);
}
