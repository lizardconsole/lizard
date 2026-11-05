import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { countTeamMembersByRole } from "@/lib/auth/store";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await permission.teamById(id, "manager");
    return ok(await countTeamMembersByRole(id));
  } catch (e) {
    return fail(e);
  }
}
