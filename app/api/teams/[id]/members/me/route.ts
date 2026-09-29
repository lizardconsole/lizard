import { ok, fail } from "@/lib/api";
import { AuthError, requireUser } from "@/lib/auth/session";
import { isTeamMember, isTeamManager, countTeamManagers, removeTeamMember, getTeamById } from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireUser();
    if (!await isTeamMember(id, user.id)) throw new AuthError("You are not a member of this team", 404);
    if (await isTeamManager(id, user.id) && await countTeamManagers(id) <= 1) {
      return fail(new Error("You're the only manager — promote someone else before leaving"));
    }
    const team = await getTeamById(id);
    await removeTeamMember(id, user.id);
    logAudit({ actor: user.id, action: "team_member_removed", sql: `${user.email} ← ${team?.name ?? id} (left)` });
    return ok({ left: true });
  } catch (e) {
    return fail(e);
  }
}
