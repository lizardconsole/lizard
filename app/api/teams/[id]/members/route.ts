import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireTeamManager } from "@/lib/auth/session";
import {
  listTeamMembers,
  addTeamMember,
  removeTeamMember,
  setTeamMemberRole,
  countTeamManagers,
  isTeamManager,
  getUserById,
  getTeamById,
} from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

type Params = { params: Promise<{ id: string }> };

const postSchema = z.object({ userId: z.string() });
const patchSchema = z.object({ userId: z.string(), role: z.enum(["member", "manager"]) });

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await requireTeamManager(id);
    return ok(listTeamMembers(id));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const team = getTeamById(id);
    if (!team) return fail(new Error("Team not found"));
    const body = postSchema.parse(await req.json());
    const target = getUserById(body.userId);
    if (!target) return fail(new Error("User not found"));
    addTeamMember(id, body.userId);
    // logAudit's `connections` is strictly real DB connection ids (see
    // audit-tab.tsx) — team/member identity for this entry goes in `sql`,
    // the one free-text field, same as every other non-query action reusing this log.
    logAudit({ actor: user.id, action: "team_member_added", sql: `${target.email} → ${team.name}` });
    return ok(listTeamMembers(id));
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}

// Promote/demote a member. Demoting the team's last manager is rejected —
// otherwise the team is stuck waiting on a global admin to staff it again.
export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const body = patchSchema.parse(await req.json());
    if (body.role === "member" && isTeamManager(id, body.userId) && countTeamManagers(id) <= 1) {
      return fail(new Error("This team needs at least one manager — promote someone else first"));
    }
    setTeamMemberRole(id, body.userId, body.role);
    logAudit({ actor: user.id, action: "team_member_role_changed", sql: `${body.userId} → ${body.role}` });
    return ok(listTeamMembers(id));
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const userId = new URL(req.url).searchParams.get("userId");
    if (!userId) return fail(new Error("userId is required"));
    if (isTeamManager(id, userId) && countTeamManagers(id) <= 1) {
      return fail(new Error("This team needs at least one manager — promote someone else before removing this one"));
    }
    const team = getTeamById(id);
    const target = getUserById(userId);
    removeTeamMember(id, userId);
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
