import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { updateUser, deleteUser, getUserById, listManagedTeams, listTeamsWithRoleForUsers } from "@/lib/auth/store";
import { countOwnedResources } from "@/lib/metadata/store";
import { assertPasswordAuth } from "@/lib/auth/auth-mode";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const requester = await permission();
    if (!requester.isAdmin && (await listManagedTeams(requester.id)).length === 0) {
      throw new AuthError("You do not manage any team", 403);
    }
    const { id } = await params;
    const user = await getUserById(id);
    if (!user) return fail(new Error("User not found"));
    if (!requester.isAdmin) return ok({ id: user.id, email: user.email, name: user.name });
    const teams = await listTeamsWithRoleForUsers([user.id]);
    return ok({ ...user, teams: teams.get(user.id) ?? [] });
  } catch (e) {
    return fail(e);
  }
}

const patchSchema = z.object({
  name: z.string().nullable().optional(),
  disabled: z.boolean().optional(),
  password: z.string().min(8).optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  try {
    await permission.admin();
    const { id } = await params;
    const target = await getUserById(id);
    if (!target) return fail(new Error("User not found"));
    const body = patchSchema.parse(await req.json());
    if (body.password) assertPasswordAuth();
    const updated = await updateUser(id, {
      name: body.name,
      disabled: body.disabled,
      password: body.password,
    });
    return ok(updated);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const admin = await permission.admin();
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
