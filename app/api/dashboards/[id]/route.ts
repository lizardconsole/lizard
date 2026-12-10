import type { IdParams, ParamsProps } from "@/lib/types/route";
import type { DashboardRow } from "@/lib/types/dashboard";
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

function keepHiddenPanelsInRows(previous: DashboardRow[], next: DashboardRow[], hidden: Set<string>): DashboardRow[] {
  const placed = new Set(next.flatMap((row) => row.panelIds));
  return next.map((row) => {
    const before = previous.find((r) => r.id === row.id);
    const missing = (before?.panelIds ?? []).filter((pid) => hidden.has(pid) && !placed.has(pid));
    return missing.length > 0 ? { ...row, panelIds: [...row.panelIds, ...missing] } : row;
  });
}

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const d = await getDashboard(id);
    if (!d) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, d)) throw new AuthError("You do not have access to this dashboard", 403);
    await assertDashboardHasReadablePanel(user, d);
    const owner = d.ownerId ? await getUserById(d.ownerId) : null;
    const readable = await filterReadablePanels(user, d);
    const visible = new Set(readable.panels.map((p) => p.id));
    const rows = d.options.rows?.map((row) => ({ ...row, panelIds: row.panelIds.filter((pid) => visible.has(pid)) }));
    const canManage = user.isAdmin || d.ownerId === user.id;
    return ok({
      ...readable,
      options: rows ? { ...d.options, rows } : d.options,
      ...(canManage && { hiddenPanels: d.panels.length - readable.panels.length }),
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
    if (body.options?.rows) {
      const visible = new Set((await filterReadablePanels(user, existing)).panels.map((p) => p.id));
      const hidden = new Set(existing.panels.filter((p) => !visible.has(p.id)).map((p) => p.id));
      if (hidden.size > 0) body.options.rows = keepHiddenPanelsInRows(existing.options.rows ?? [], body.options.rows, hidden);
    }
    await updateDashboard(id, body);
    return ok({ updated: true });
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
