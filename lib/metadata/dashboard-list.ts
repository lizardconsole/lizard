import type { User } from "@/lib/auth/store";
import { listDashboards, listPinnedDashboardIds } from "@/lib/metadata/store";
import { filterReadablePanels } from "@/lib/auth/session";
import type { Dashboard } from "@/lib/types";

export interface DashboardListQuery {
  q?: string;
  limit: number;
  pinnedOnly?: boolean;
}

export interface DashboardListPage {
  rows: (Dashboard & { pinned: boolean })[];
  total: number;
}

// Shared by /api/dashboards and the authenticated layout, which builds the
// sidebar's pinned page during its server render. The panel filtering below is
// a disclosure rule, not a display one — a second copy of it would be a leak
// waiting to happen.
export function listDashboardsFor(user: User, { q, limit, pinnedOnly = false }: DashboardListQuery): DashboardListPage {
  const pinned = listPinnedDashboardIds(user.id);
  const page = listDashboards({ userId: user.id, isAdmin: user.role === "admin", q, limit });
  const rows = page.rows.map((d) => ({ ...filterReadablePanels(user, d), pinned: pinned.has(d.id) }));
  // Applied after the page, deliberately: pins are per-user state in a
  // separate table, and the set is tiny, so filtering here beats joining it
  // into the visibility query.
  if (!pinnedOnly) return { rows, total: page.total };
  const pins = rows.filter((d) => d.pinned);
  return { rows: pins, total: pins.length };
}
