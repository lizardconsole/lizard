import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { isTeamMember, removeTeamMember, getTeamById } from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/audit";
import { assertMembershipEditable } from "@/lib/auth/auth-mode";

type Params = ParamsProps<IdParams>;

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await permission("session");
    assertMembershipEditable(user);
    if (!(await isTeamMember(id, user.id))) throw new AuthError("You are not a member of this team", 404);
    const team = await getTeamById(id);
    await removeTeamMember(id, user.id);
    logAudit({ actor: user.id, action: "team_member_removed", sql: `${user.email} ← ${team?.name ?? id} (left)` });
    return ok({ left: true });
  } catch (e) {
    return fail(e);
  }
}
