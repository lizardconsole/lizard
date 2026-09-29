import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAdmin, requireUser, AuthError } from "@/lib/auth/session";
import { updateUser, deleteUser, getUserById, listUsers, listManagedTeams, listTeamsWithRoleForUser } from "@/lib/auth/store";
import { countOwnedResources, logAudit } from "@/lib/metadata/store";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  try {
    const requester = await requireUser();
    if (requester.role !== "admin" && (await listManagedTeams(requester.id)).length === 0) {
      throw new AuthError("You do not manage any team", 403);
    }
    const { id } = await params;
    const user = await getUserById(id);
    if (!user) return fail(new Error("User not found"));
    if (requester.role !== "admin") return ok({ id: user.id, email: user.email, name: user.name });
    return ok({ ...user, teams: await listTeamsWithRoleForUser(user.id) });
  } catch (e) {
    return fail(e);
  }
}

const patchSchema = z.object({
  name: z.string().nullable().optional(),
  role: z.enum(["admin", "user"]).optional(),
  disabled: z.boolean().optional(),
  password: z.string().min(8).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    const target = await getUserById(id);
    if (!target) return fail(new Error("User not found"));
    const body = patchSchema.parse(await req.json());
    if ((body.role && body.role !== "admin") || body.disabled) {
      const admins = (await listUsers()).filter((u) => u.role === "admin" && !u.disabled);
      if (target.role === "admin" && admins.length <= 1) {
        return fail(new Error("Cannot demote or disable the last admin"));
      }
    }
    const updated = await updateUser(id, {
      name: body.name,
      role: body.role,
      disabled: body.disabled,
      password: body.password,
    });
    if (body.role && body.role !== target.role) {
      logAudit({ actor: admin.id, action: "user_role_changed", sql: `${target.email}: ${target.role} → ${body.role}` });
    }
    return ok(updated);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    if (id === admin.id) return fail(new Error("You cannot delete your own account"));
    const owned = await countOwnedResources(id);
    if (owned.dashboards > 0 || owned.savedViews > 0) {
      const parts = [];
      if (owned.dashboards) parts.push(`${owned.dashboards} dashboard${owned.dashboards === 1 ? "" : "s"}`);
      if (owned.savedViews) parts.push(`${owned.savedViews} saved view${owned.savedViews === 1 ? "" : "s"}`);
      return fail(new Error(`This user owns ${parts.join(" and ")} — reassign or delete them first`));
    }
    await deleteUser(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
