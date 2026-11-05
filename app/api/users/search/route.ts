import { ok, fail } from "@/lib/api";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { searchUsers, listManagedTeams } from "@/lib/auth/store";

export async function GET(req: Request) {
  try {
    const user = await permission();
    if (!user.isAdmin && (await listManagedTeams(user.id)).length === 0) {
      throw new AuthError("You do not manage any team", 403);
    }
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
    const found = await searchUsers(q, limit);
    return ok(found.map((u) => ({ id: u.id, email: u.email, name: u.name })));
  } catch (e) {
    return fail(e);
  }
}
