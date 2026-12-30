import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { updateUser, deleteUser, getUserById, listManagedTeams, listTeamsWithRoleForUsers } from "@/lib/auth/store";
import { countOwnedResources } from "@/lib/metadata/store";
import { assertPasswordAuth } from "@/lib/auth/auth-mode";
import { utcToIso } from "@/lib/timezone";

const getRouteParams = createParams({ id: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { id }) {
  const requester = await permission("session");
  if (!requester.isAdmin && (await listManagedTeams(requester.id)).length === 0) {
    abort.forbidden("You do not manage any team");
  }
  const user = await getUserById(id);
  abort.assert(user, "User not found");
  if (!(await permission.can.view(requester, id))) return { id: user.id, email: user.email, name: user.name };
  const teams = await listTeamsWithRoleForUsers([user.id], { managerUserId: requester.isAdmin ? undefined : requester.id });
  const detail = { ...user, createdAt: utcToIso(user.createdAt), teams: teams.get(user.id) ?? [] };
  if (!requester.isAdmin) return detail;
  return { ...detail, owned: await countOwnedResources(user.id) };
});

const getBody = createBody(
  z.object({
    name: z.string().nullable().optional(),
    disabled: z.boolean().optional(),
    password: z.string().min(8).optional(),
  }),
);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { id }) {
  await permission.admin();
  abort.assert(await getUserById(id), "User not found");
  if (body.password) assertPasswordAuth();
  return await updateUser(id, {
    name: body.name,
    disabled: body.disabled,
    password: body.password,
  });
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { id }) {
  const admin = await permission.admin();
  if (id === admin.id) abort.badRequest("You cannot delete your own account");
  await deleteUser(id);
  return { deleted: true };
});
