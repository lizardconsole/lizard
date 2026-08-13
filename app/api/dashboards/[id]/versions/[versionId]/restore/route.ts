import { fail, ok } from "@/lib/api";
import { getDashboard, restoreDashboardVersion } from "@/lib/metadata/store";
import { AuthError, requireEditor, canAccessDashboard } from "@/lib/auth/session";

type Params = { params: Promise<{ id: string; versionId: string }> };

export async function POST(_req: Request, { params }: Params) {
  try {
    const user = await requireEditor();
    const { id, versionId } = await params;
    const d = getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, d)) throw new AuthError("You do not have access to this dashboard", 403);
    const parsedId = Number(versionId);
    if (!Number.isInteger(parsedId)) return fail(new Error("Invalid version id"));
    const restored = restoreDashboardVersion(id, parsedId);
    if (!restored) return fail(new Error("Version not found"));
    return ok({ restored: true });
  } catch (e) {
    return fail(e);
  }
}
