import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { dashboardPatchSchema } from "@/lib/schemas/dashboard";
import { deleteDashboard, getDashboard, updateDashboard, listPinnedDashboardIds } from "@/lib/metadata/dashboard";
import {
  AuthError,
  filterReadablePanels,
  canAccessDashboard,
  assertDashboardHasReadablePanel,
  assertDashboardEditAccess,
  assertOwnershipRecipient,
  getUserById,
} from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { utcToIso } from "@/lib/timezone";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, d)) throw new AuthError("You do not have access to this dashboard", 403);
    await assertDashboardHasReadablePanel(user, d);
    const owner = d.ownerId ? await getUserById(d.ownerId) : null;
    return ok({
      ...(await filterReadablePanels(user, d)),
      createdAt: utcToIso(d.createdAt),
      pinned: (await listPinnedDashboardIds(user.id)).has(id),
      ownerName: owner?.name ?? null,
      ownerEmail: owner?.email ?? null,
    });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const existing = await getDashboard(id);
    if (!existing) return fail(new Error("Dashboard not found"));
    assertDashboardEditAccess(user, existing);
    const body = dashboardPatchSchema.parse(await req.json());
    if (body.ownerId !== undefined && body.ownerId !== existing.ownerId) {
      if (!user.isAdmin) throw new AuthError("Only an admin can transfer a dashboard", 403);
      await assertOwnershipRecipient(body.ownerId);
    }
    await updateDashboard(id, body);
    return ok(await getDashboard(id));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const existing = await getDashboard(id);
    if (!existing) return fail(new Error("Dashboard not found"));
    assertDashboardEditAccess(user, existing);
    await deleteDashboard(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
