import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { updateTeam, deleteTeam, getTeamById } from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const team = await getTeamById(id);
    if (!team) return fail(new Error("Team not found"));
    return ok(team);
  } catch (e) {
    return fail(e);
  }
}

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    if (!(await getTeamById(id))) return fail(new Error("Team not found"));
    const body = patchSchema.parse(await req.json());
    const updated = await updateTeam(id, { name: body.name, tags: body.tags });
    return ok(updated);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const team = await getTeamById(id);
    await deleteTeam(id);
    logAudit({ actor: user.id, action: "team_deleted", sql: team?.name ?? id });
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
