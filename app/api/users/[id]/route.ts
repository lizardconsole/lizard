import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { updateUser, deleteUser, getUserById, listUsers } from "@/lib/auth/store";
import { countOwnedResources, logAudit } from "@/lib/metadata/store";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().nullable().optional(),
  role: z.enum(["admin", "editor", "viewer"]).optional(),
  disabled: z.boolean().optional(),
  password: z.string().min(8).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    const target = getUserById(id);
    if (!target) return fail(new Error("User not found"));
    const body = patchSchema.parse(await req.json());
    // don't let an admin demote/disable the last remaining admin (or themselves into lockout)
    if ((body.role && body.role !== "admin") || body.disabled) {
      const admins = listUsers().filter((u) => u.role === "admin" && !u.disabled);
      if (target.role === "admin" && admins.length <= 1) {
        return fail(new Error("Cannot demote or disable the last admin"));
      }
    }
    const updated = updateUser(id, body);
    if (body.role && body.role !== target.role) {
      logAudit({ actor: admin.id, action: "user_role_changed", sql: `${target.email}: ${target.role} → ${body.role}` });
    }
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
    const admin = await requireAdmin();
    const { id } = await params;
    if (id === admin.id) return fail(new Error("You cannot delete your own account"));
    const owned = countOwnedResources(id);
    if (owned.dashboards > 0 || owned.savedViews > 0) {
      const parts = [];
      if (owned.dashboards) parts.push(`${owned.dashboards} dashboard${owned.dashboards === 1 ? "" : "s"}`);
      if (owned.savedViews) parts.push(`${owned.savedViews} saved view${owned.savedViews === 1 ? "" : "s"}`);
      return fail(new Error(`This user owns ${parts.join(" and ")} — reassign or delete them first`));
    }
    deleteUser(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
