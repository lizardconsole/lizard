import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireTeamManager } from "@/lib/auth/session";
import { listTeamMembers, addTeamMember, removeTeamMember, setTeamMemberRole, getUserById, getTeamById } from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

type Params = ParamsProps<IdParams>;

const postSchema = z.object({ userId: z.string() });
const patchSchema = z.object({ userId: z.string(), role: z.enum(["reader", "editor", "manager"]) });

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await requireTeamManager(id);
    return ok(await listTeamMembers(id));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const team = await getTeamById(id);
    if (!team) return fail(new Error("Team not found"));
    const body = postSchema.parse(await req.json());
    const target = await getUserById(body.userId);
    if (!target) return fail(new Error("User not found"));
    await addTeamMember(id, body.userId);
    logAudit({ actor: user.id, action: "team_member_added", sql: `${target.email} → ${team.name}` });
    return ok(await listTeamMembers(id));
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const body = patchSchema.parse(await req.json());
    await setTeamMemberRole(id, body.userId, body.role);
    logAudit({ actor: user.id, action: "team_member_role_changed", sql: `${body.userId} → ${body.role}` });
    return ok(await listTeamMembers(id));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const userId = new URL(req.url).searchParams.get("userId");
    if (!userId) return fail(new Error("userId is required"));
    const team = await getTeamById(id);
    const target = await getUserById(userId);
    await removeTeamMember(id, userId);
    logAudit({
      actor: user.id,
      action: "team_member_removed",
      sql: `${target?.email ?? userId} ← ${team?.name ?? id}`,
    });
    return ok({ removed: true });
  } catch (e) {
    return fail(e);
  }
}
