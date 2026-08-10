import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { updateTeam, deleteTeam, getTeamById } from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    if (!getTeamById(id)) return fail(new Error("Team not found"));
    const body = patchSchema.parse(await req.json());
    const updated = updateTeam(id, body);
    return ok(updated);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const team = getTeamById(id);
    deleteTeam(id);
    logAudit({ actor: user.id, action: "team_deleted", sql: team?.name ?? id });
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
