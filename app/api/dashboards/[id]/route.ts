import { ok, fail } from "@/lib/api";
import { dashboardPatchSchema } from "@/lib/schemas/dashboard";
import { deleteDashboard, getDashboard, updateDashboard, listPinnedDashboardIds } from "@/lib/metadata/store";
import {
  AuthError,
  requireUser,
  requireEditor,
  filterReadablePanels,
  canAccessDashboard,
  assertOwnTeams,
} from "@/lib/auth/session";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const d = getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, d)) throw new AuthError("You do not have access to this dashboard", 403);
    return ok({ ...filterReadablePanels(user, d), pinned: listPinnedDashboardIds(user.id).has(id) });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await requireEditor();
    const { id } = await params;
    const existing = getDashboard(id);
    if (!existing) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, existing)) throw new AuthError("You do not have access to this dashboard", 403);
    const body = dashboardPatchSchema.parse(await req.json());
    if (body.teamIds !== undefined) await assertOwnTeams(user, body.teamIds);
    updateDashboard(id, body);
    return ok(getDashboard(id));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireEditor();
    const { id } = await params;
    const existing = getDashboard(id);
    if (!existing) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, existing)) throw new AuthError("You do not have access to this dashboard", 403);
    deleteDashboard(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
