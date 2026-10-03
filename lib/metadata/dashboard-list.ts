import type { User } from "@/lib/auth/store";
import { listDashboards, listPinnedDashboardIds } from "@/lib/metadata/store";
import { filterReadablePanels } from "@/lib/auth/session";
import type { Dashboard, DashboardSummary } from "@/lib/types";

export interface DashboardListQuery {
  q?: string;
  tags?: string[];
  limit: number;
  offset?: number;
  pinnedOnly?: boolean;
}

export interface DashboardListPage {
  rows: DashboardSummary[];
  total: number;
}

function toDashboardSummary(d: Dashboard, pinned: boolean): DashboardSummary {
  return {
    id: d.id,
    name: d.name,
    refreshSeconds: d.refreshSeconds,
    createdAt: d.createdAt,
    ownerId: d.ownerId,
    options: d.options,
    shared: d.shared,
    teamIds: d.teamIds,
    tags: d.tags,
    panelCount: d.panels.length,
    pinned,
  };
}

export async function listDashboardsFor(
  user: User,
  { q = "", tags = [], limit, offset = 0, pinnedOnly = false }: DashboardListQuery,
): Promise<DashboardListPage> {
  const pinned = await listPinnedDashboardIds(user.id);
  const page = await listDashboards({ userId: user.id, isAdmin: user.role === "admin", q, tags, pinnedOnly, limit, offset });
  const rows = await Promise.all(page.rows.map(async (d) => toDashboardSummary(await filterReadablePanels(user, d), pinned.has(d.id))));
  return { rows, total: page.total };
}
