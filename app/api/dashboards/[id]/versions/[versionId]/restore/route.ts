import type { DashboardVersionParams, ParamsProps } from "@/lib/types/route";
import { fail, ok } from "@/lib/api";
import { getDashboard, getDashboardVersion, restoreDashboardVersion } from "@/lib/metadata/dashboard";
import { assertCanReadPanels, assertDashboardEditAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

type Params = ParamsProps<DashboardVersionParams>;

export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id, versionId } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    await assertDashboardEditAccess(user, d);
    const parsedId = Number(versionId);
    if (!Number.isInteger(parsedId)) return fail(new Error("Invalid version id"));
    const version = await getDashboardVersion(id, parsedId);
    if (!version) return fail(new Error("Version not found"));
    await assertCanReadPanels(user, [...d.panels, ...version.snapshot.panels]);
    const restored = await restoreDashboardVersion(id, parsedId);
    if (!restored) return fail(new Error("Version not found"));
    return ok({ restored: true });
  } catch (e) {
    return fail(e);
  }
}
