import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getDashboard, setDashboardPinned } from "@/lib/metadata/store";
import { AuthError, requireUser, canAccessDashboard } from "@/lib/auth/session";

// Pinning is a personal preference — any authenticated user (a bare "user"
// role, or a reader-tier team member, too) can pin dashboards for their own
// sidebar, hence requireUser rather than an edit-access check.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const dash = getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    if (!canAccessDashboard(user, dash)) throw new AuthError("You do not have access to this dashboard", 403);
    const { pinned } = z.object({ pinned: z.boolean() }).parse(await req.json());
    setDashboardPinned(user.id, id, pinned);
    return ok({ pinned });
  } catch (e) {
    return fail(e);
  }
}
