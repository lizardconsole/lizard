import type { DashboardVersionParams, ParamsProps } from "@/lib/types/route";
import { fail, ok } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { logAudit } from "@/lib/metadata/audit";
import { getDashboard, getDashboardVersion, restoreDashboardVersion } from "@/lib/metadata/dashboard";
import { assertCanReadPanels, assertCanReadVariableConnections, assertDashboardEditAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

type Params = ParamsProps<DashboardVersionParams>;

export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id, versionId } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new CrudError("Dashboard not found", 404));
    await assertDashboardEditAccess(user, d);
    const parsedId = Number(versionId);
    if (!Number.isInteger(parsedId)) return fail(new CrudError("Invalid version id"));
    const version = await getDashboardVersion(id, parsedId);
    if (!version) return fail(new CrudError("Version not found", 404));
    await assertCanReadPanels(user, [...d.panels, ...version.snapshot.panels]);
    await assertCanReadVariableConnections(user, version.snapshot.variables);
    const restored = await restoreDashboardVersion(id, parsedId, user.id);
    if (!restored) return fail(new CrudError("Version not found", 404));
    logAudit({ actor: user.id, action: "dashboard_edited", sql: `${version.snapshot.name} (restored version ${parsedId})` });
    return ok({ restored: true });
  } catch (e) {
    return fail(e);
  }
}
