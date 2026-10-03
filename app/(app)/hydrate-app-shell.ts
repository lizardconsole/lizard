import type { QueryClient } from "@tanstack/react-query";
import type { User } from "@/lib/auth/store";
import { readableConnectionIds, canWrite, listTeamRolesForUser } from "@/lib/auth/store";
import { publicUser } from "@/lib/auth/public-user";
import { listConnectionOptions, getConnectionOption, getUserPref, type ConnectionPickerRow } from "@/lib/metadata/store";
import { toConnectionOption } from "@/lib/metadata/connection-option";
import { listDashboardsFor } from "@/lib/metadata/dashboard-list";
import { ME_QUERY_KEY, connectionListKey, dashboardListKey, userPrefKey } from "@/lib/query-keys";
import { SIDEBAR_CONNECTION_PREF_KEY, SIDEBAR_OPEN_PREF_KEY, SIDEBAR_PINS_OPEN_PREF_KEY } from "@/components/sidebar/pref-keys";
import { DEFAULT_PAGE_SIZE, MAX_PINNED_DASHBOARDS } from "@/config";

const PINNED_PAGE = MAX_PINNED_DASHBOARDS + 1;

export async function resolveSidebarConnectionSeed(
  rows: ConnectionPickerRow[],
  readable: "all" | Set<string>,
  savedConnectionName: string | null,
): Promise<string> {
  if (!savedConnectionName) return "";
  if (rows.some((c) => c.name === savedConnectionName)) return savedConnectionName;
  const saved = await getConnectionOption(savedConnectionName);
  if (!saved || (readable !== "all" && !readable.has(saved.id))) return "";
  rows.push(saved);
  return savedConnectionName;
}

export async function hydrateAppShell(qc: QueryClient, user: User): Promise<void> {
  const readable = await readableConnectionIds(user);
  const { rows } = await listConnectionOptions({ q: undefined, tags: [], readable, limit: DEFAULT_PAGE_SIZE });
  const savedConnectionName = (await getUserPref(user.id, SIDEBAR_CONNECTION_PREF_KEY)) as string | null;
  const seedSavedConnection = await resolveSidebarConnectionSeed(rows, readable, savedConnectionName);

  qc.setQueryData(ME_QUERY_KEY, { user: publicUser(user, await listTeamRolesForUser(user.id)) });
  qc.setQueryData(
    connectionListKey("", [], DEFAULT_PAGE_SIZE),
    await Promise.all(rows.map(async (c) => toConnectionOption(c, await canWrite(user, c.id)))),
  );
  qc.setQueryData(dashboardListKey("", PINNED_PAGE, true), await listDashboardsFor(user, { limit: PINNED_PAGE, pinnedOnly: true }));
  qc.setQueryData(userPrefKey(SIDEBAR_CONNECTION_PREF_KEY), seedSavedConnection);

  const savedOpen = await getUserPref(user.id, SIDEBAR_OPEN_PREF_KEY);
  qc.setQueryData(userPrefKey(SIDEBAR_OPEN_PREF_KEY), savedOpen !== false);

  const savedPinsOpen = await getUserPref(user.id, SIDEBAR_PINS_OPEN_PREF_KEY);
  qc.setQueryData(userPrefKey(SIDEBAR_PINS_OPEN_PREF_KEY), savedPinsOpen !== false);
}
