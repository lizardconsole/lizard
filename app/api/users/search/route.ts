import { ok, fail } from "@/lib/api";
import { requireUser, AuthError } from "@/lib/auth/session";
import { searchUsers, listManagedTeams } from "@/lib/auth/store";

// Backs UserCombobox — an admin's Create-user form and a team manager's "add
// member" picker both need to find someone by name/email, but neither needs
// (or should see) role/disabled/other team memberships, so this stays a
// separate, trimmed endpoint rather than a mode of GET /api/users.
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    if (user.role !== "admin" && listManagedTeams(user.id).length === 0) {
      throw new AuthError("You do not manage any team", 403);
    }
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
    const found = searchUsers(q, limit);
    return ok(found.map((u) => ({ id: u.id, email: u.email, name: u.name })));
  } catch (e) {
    return fail(e);
  }
}
