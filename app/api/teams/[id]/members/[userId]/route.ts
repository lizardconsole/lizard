import type { ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { abort } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { getTeamMember } from "@/lib/auth/store";

interface TeamMemberParams {
  id: string;
  userId: string;
}

type Params = ParamsProps<TeamMemberParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id, userId } = await params;
    await permission.teamById(id, "manager");
    const member = await getTeamMember(id, userId);
    abort.assert(member, "Not a member of this team");
    return ok(member);
  } catch (e) {
    return fail(e);
  }
}
