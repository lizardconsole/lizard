import type { DashboardVersionParams, ParamsProps } from "@/lib/types/route";
import { fail, ok } from "@/lib/api";
import { getDashboard, restoreDashboardVersion } from "@/lib/metadata/store";
import { requireUser, assertDashboardEditAccess } from "@/lib/auth/session";

type Params = ParamsProps<DashboardVersionParams>;

export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id, versionId } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    await assertDashboardEditAccess(user, d);
    const parsedId = Number(versionId);
    if (!Number.isInteger(parsedId)) return fail(new Error("Invalid version id"));
    const restored = await restoreDashboardVersion(id, parsedId);
    if (!restored) return fail(new Error("Version not found"));
    return ok({ restored: true });
  } catch (e) {
    return fail(e);
  }
}
