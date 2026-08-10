import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import {
  listUsers,
  searchUsers,
  createUser,
  getUserByEmail,
  listTeamsForUser,
  addTeamMember,
  getTeamById,
} from "@/lib/auth/store";

const createSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().optional(),
  role: z.enum(["admin", "editor", "viewer"]),
  teamIds: z.array(z.string()).optional(),
});

export async function GET(req: Request) {
  try {
    await requireAdmin();
    // `q` backs the user pickers (see UserCombobox): they search rather than
    // load the whole table, so a large deployment doesn't ship every user to
    // the browser to fill a dropdown. Without it the behaviour is unchanged —
    // the Users tab still lists everyone.
    const q = new URL(req.url).searchParams.get("q");
    const limit = Math.min(50, Math.max(1, Number(new URL(req.url).searchParams.get("limit")) || 20));
    const found = q === null ? listUsers() : searchUsers(q, limit);
    const users = found.map((u) => ({
      ...u,
      teams: listTeamsForUser(u.id).map((t) => ({ id: t.id, name: t.name })),
    }));
    return ok(users);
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
    for (const teamId of body.teamIds ?? []) if (getTeamById(teamId)) addTeamMember(teamId, user.id);
    return ok(user, { status: 201 });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
