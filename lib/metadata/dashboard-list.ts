import type { User } from "@/lib/auth/store";
import { listDashboards, listPinnedDashboardIds } from "@/lib/metadata/store";
import { filterReadablePanels } from "@/lib/auth/session";
import type { Dashboard, DashboardSummary } from "@/lib/types";

export interface DashboardListQuery {
  q?: string;
  limit: number;
  pinnedOnly?: boolean;
}

export interface DashboardListPage {
  rows: DashboardSummary[];
  total: number;
}

// panels/variables are dropped here, not earlier in listDashboards: the
// panel *filtering* (below) still needs each panel's real spec (it reads
// query.connections to decide readability) — only the response shape gets
// trimmed, once filtering is done with it.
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

// Shared by /api/dashboards and the authenticated layout, which builds the
// sidebar's pinned page during its server render. The panel filtering below is
// a disclosure rule, not a display one — a second copy of it would be a leak
// waiting to happen.
export function listDashboardsFor(user: User, { q, limit, pinnedOnly = false }: DashboardListQuery): DashboardListPage {
  const pinned = listPinnedDashboardIds(user.id);
  const page = listDashboards({ userId: user.id, isAdmin: user.role === "admin", q, limit });
  const rows = page.rows.map((d) => toDashboardSummary(filterReadablePanels(user, d), pinned.has(d.id)));
  // Applied after the page, deliberately: pins are per-user state in a
  // separate table, and the set is tiny, so filtering here beats joining it
  // into the visibility query.
  if (!pinnedOnly) return { rows, total: page.total };
  const pins = rows.filter((d) => d.pinned);
  return { rows: pins, total: pins.length };
}
