import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { requireAdmin, requireUser, AuthError } from "@/lib/auth/session";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";
import {
  listUsersPage,
  createUser,
  getUserByEmail,
  listTeamsWithRoleForUser,
  listManagedTeams,
  addTeamMember,
  setTeamMemberRole,
  getTeamById,
} from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

const createSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().optional(),
  role: z.enum(["admin", "user"]),
  teams: z.array(z.object({ id: z.string(), role: z.enum(["reader", "editor", "manager"]) })).optional(),
});

const getQuery = createSearchParams({
  q: z.string().default(""),
  role: z.enum(["admin", "user"]).optional(),
  teamId: z.string().optional(),
  teamRole: z.enum(["reader", "editor", "manager"]).optional(),
  pageSize: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  page: z.coerce.number().int().min(1).default(1),
});

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const query = getQuery(req);
    const { rows, total } = await listUsersPage({
      q: query.q,
      role: query.role,
      teamId: query.teamId,
      teamRole: query.teamRole,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    const users = await Promise.all(rows.map(async (u) => ({ ...u, teams: await listTeamsWithRoleForUser(u.id) })));
    return ok(users, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireUser();
    const isAdmin = actor.role === "admin";
    const managedTeamIds = isAdmin ? null : new Set((await listManagedTeams(actor.id)).map((t) => t.id));
    if (!isAdmin && managedTeamIds!.size === 0) {
      throw new AuthError("Admins and team managers only", 403);
    }
    const body = createSchema.parse(await req.json());
    if (!isAdmin) {
      if (body.role !== "user") throw new AuthError("Only admins can create admin accounts", 403);
      const teams = body.teams ?? [];
      if (teams.length === 0 || teams.some((t) => !managedTeamIds!.has(t.id))) {
        throw new AuthError("You can only add this user to a team you manage", 403);
      }
    }
    if (await getUserByEmail(body.email)) return fail(new Error("A user with that email already exists"));
    const user = await createUser({ email: body.email, password: body.password, name: body.name ?? null, role: body.role });
    for (const t of body.teams ?? []) {
      if (!(await getTeamById(t.id))) continue;
      await addTeamMember(t.id, user.id);
      if (t.role !== "reader") await setTeamMemberRole(t.id, user.id, t.role);
    }
    logAudit({ actor: actor.id, action: "user_created", sql: user.email });
    return ok(user, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
