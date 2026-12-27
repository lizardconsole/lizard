import type { DashboardParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { getDashboard, listDashboardVersions } from "@/lib/metadata/dashboard";
import { assertDashboardAccess, getUserById } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";

type Params = ParamsProps<DashboardParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { dashboard } = await params;
    const d = await getDashboard(dashboard);
    if (!d) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardAccess(user, d);
    const timezone = await requestTimezone();
    const versions = await Promise.all(
      (await listDashboardVersions(dashboard)).map(async (v) => {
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
