import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";
import {
  listUsersPage,
  createUser,
  getUserByEmail,
  listTeamsWithRoleForUser,
  addTeamMember,
  setTeamMemberRole,
  getTeamById,
} from "@/lib/auth/store";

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
    const query = getQuery(new URL(req.url));
    const { rows, total } = listUsersPage({
      q: query.q,
      role: query.role,
      teamId: query.teamId,
      teamRole: query.teamRole,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    const users = rows.map((u) => ({ ...u, teams: listTeamsWithRoleForUser(u.id) }));
    return ok(users, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const body = createSchema.parse(await req.json());
    if (getUserByEmail(body.email)) return fail(new Error("A user with that email already exists"));
    const user = createUser(body);
    // Silently skips a stale id (team deleted between page load and submit)
    // rather than failing the whole account creation over it.
    for (const t of body.teams ?? []) {
      if (!getTeamById(t.id)) continue;
      addTeamMember(t.id, user.id);
      if (t.role !== "reader") setTeamMemberRole(t.id, user.id, t.role);
    }
    return ok(user, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
