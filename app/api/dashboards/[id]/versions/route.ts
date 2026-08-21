import { ok, fail } from "@/lib/api";
import { getDashboard, listDashboardVersions, addDashboardVersion } from "@/lib/metadata/store";
import { toDashboardExport } from "@/lib/dashboard-export";
import {
  AuthError,
  requireUser,
  requireEditor,
  canAccessDashboard,
  filterReadableExport,
  getUserById,
} from "@/lib/auth/session";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const d = getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, d)) throw new AuthError("You do not have access to this dashboard", 403);
    // Snapshot carries every panel's SQL and connection names, so it gets the
    // same per-connection filter as a live dashboard read — and panelCount is
    // taken after filtering, so the count can't hint at what was withheld.
    // createdAt is stored UTC by SQLite, which has no session timezone — so
    // it's rendered here, like the audit log's.
    const timezone = await requestTimezone();
    const versions = listDashboardVersions(id).map((v) => {
      const snapshot = filterReadableExport(user, v.snapshot);
      return {
        ...v,
        snapshot,
        createdAt: formatUtcInZone(v.createdAt, timezone),
        createdByName: v.createdBy ? (getUserById(v.createdBy)?.name ?? getUserById(v.createdBy)?.email ?? null) : null,
        panelCount: snapshot.panels.length,
      };
    });
    return ok(versions);
  } catch (e) {
    return fail(e);
  }
}

// Called at the end of a successful Save (see the dashboard grid view's
// save flow) — snapshots whatever is currently in the database, so there's
// no body: the panel/layout writes it's capturing already landed first.
export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await requireEditor();
    const { id } = await params;
    const d = getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, d)) throw new AuthError("You do not have access to this dashboard", 403);
    addDashboardVersion(id, user.id, toDashboardExport(d));
    return ok({ saved: true }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
