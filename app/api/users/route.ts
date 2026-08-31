import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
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

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// Full, filterable listing for Settings > Users — admin-only, it exposes
// role, disabled, and every team a user belongs to. The lighter picker
// search (UserCombobox) lives at GET /api/users/search instead.
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const roleParam = url.searchParams.get("role");
    const role = roleParam === "admin" || roleParam === "user" ? roleParam : undefined;
    const teamId = url.searchParams.get("teamId") ?? undefined;
    const teamRoleParam = url.searchParams.get("teamRole");
    const teamRole =
      teamRoleParam === "reader" || teamRoleParam === "editor" || teamRoleParam === "manager"
        ? teamRoleParam
        : undefined;
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(url.searchParams.get("pageSize")) || DEFAULT_PAGE_SIZE),
    );
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const { rows, total } = listUsersPage({
      q,
      role,
      teamId,
      teamRole,
      limit: pageSize,
      offset: (page - 1) * pageSize,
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
