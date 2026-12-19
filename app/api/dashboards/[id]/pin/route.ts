import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { getDashboard, setDashboardPinned } from "@/lib/metadata/dashboard";
import { AuthError, canAccessDashboard } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

export async function PATCH(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const { id } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new CrudError("Dashboard not found", 404));
    if (!(await canAccessDashboard(user, dash))) throw new AuthError("You do not have access to this dashboard", 403);
    const { pinned } = z.object({ pinned: z.boolean() }).parse(await req.json());
    await setDashboardPinned(user.id, id, pinned);
    return ok({ pinned });
  } catch (e) {
    return fail(e);
  }
}
