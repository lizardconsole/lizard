import { z } from "zod";
import { ok } from "@/lib/api";
import { abort, createBody, createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";
import {
  listUsersPage,
  createUser,
  getUserByEmail,
  listTeamsWithRoleForUsers,
  listManagedTeams,
  addTeamMember,
  setTeamMemberRole,
  getTeamById,
} from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/audit";
import { assertPasswordAuth } from "@/lib/auth/auth-mode";

const createSchema = z.object({
  email: z.email(),
  password: z.string().min(8),
  name: z.string().optional(),
  teams: z.array(z.object({ id: z.string(), role: z.enum(["reader", "editor", "manager"]) })).optional(),
});

const getQuery = createSearchParams({
  q: z.string().default(""),
  teamId: z.string().optional(),
  teamRole: z.enum(["reader", "editor", "manager"]).optional(),
  pageSize: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  page: z.coerce.number().int().min(1).default(1),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  const actor = await permission.anyTeam("manager");
  const managerUserId = actor.isAdmin ? undefined : actor.id;
  const { rows, total } = await listUsersPage({
    q: query.q,
    teamId: query.teamId,
    teamRole: query.teamRole,
    managerUserId,
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  });
  const teams = await listTeamsWithRoleForUsers(
    rows.map((u) => u.id),
    { managerUserId },
  );
  const users = rows.map((u) => ({ ...u, teams: teams.get(u.id) ?? [] }));
  return ok(users, { headers: { "X-Total-Count": String(total) } });
});

const getBody = createBody(createSchema);

export const POST = handler(getBody, async function POST(_req, body) {
  const actor = await permission("session");
  assertPasswordAuth();
  const isAdmin = actor.isAdmin;
  const managedTeamIds = isAdmin ? null : new Set((await listManagedTeams(actor.id)).map((t) => t.id));
  if (!isAdmin && managedTeamIds!.size === 0) abort.forbidden("Admins and team managers only");
  if (!isAdmin && (body.teams ?? []).some((t) => !managedTeamIds!.has(t.id))) {
    abort.forbidden("You can only add this user to a team you manage");
  }
  if (await getUserByEmail(body.email)) abort.conflict("A user with that email already exists");
  const user = await createUser({ email: body.email, password: body.password, name: body.name ?? null });
  for (const t of body.teams ?? []) {
    if (!(await getTeamById(t.id))) continue;
    await addTeamMember(t.id, user.id);
    if (t.role !== "reader") await setTeamMemberRole(t.id, user.id, t.role);
  }
  logAudit({ actor: actor.id, action: "user_created", sql: user.email });
  return ok(user, { status: 201 });
});
