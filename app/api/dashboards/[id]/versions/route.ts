import { ok, fail } from "@/lib/api";
import { getDashboard, listDashboardVersions, addDashboardVersion } from "@/lib/metadata/store";
import { toDashboardExport } from "@/lib/dashboard-export";
import {
  AuthError,
  requireUser,
  canAccessDashboard,
  assertDashboardEditAccess,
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

export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const d = getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    assertDashboardEditAccess(user, d);
    addDashboardVersion(id, user.id, toDashboardExport(d));
    return ok({ saved: true }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
