import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { getDashboard, listDashboardVersions, addDashboardVersion } from "@/lib/metadata/dashboard";
import { toDashboardExport } from "@/lib/dashboard-export";
import { assertDashboardAccess, assertDashboardEditAccess, getUserById } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    await assertDashboardAccess(user, d);
    const timezone = await requestTimezone();
    const versions = await Promise.all(
      (await listDashboardVersions(id)).map(async (v) => {
        const creator = v.createdBy ? await getUserById(v.createdBy) : null;
        return {
          ...v,
          createdAt: formatUtcInZone(v.createdAt, timezone),
          createdByName: creator?.name ?? creator?.email ?? null,
          panelCount: v.snapshot.panels.length,
        };
      }),
    );
    return ok(versions);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    await assertDashboardEditAccess(user, d);
    await addDashboardVersion(id, user.id, toDashboardExport(d));
    return ok({ saved: true }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
