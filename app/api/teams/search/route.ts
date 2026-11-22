import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { searchTeams } from "@/lib/auth/store";
import { pageLimit } from "@/config";

export async function GET(req: Request) {
  try {
    const user = await permission.anyTeam("manager");
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = pageLimit(Number(url.searchParams.get("limit")));
    const found = await searchTeams(q, { limit, managerUserId: user.isAdmin ? undefined : user.id });
    return ok(found.map((t) => ({ id: t.id, name: t.name, label: t.label })));
  } catch (e) {
    return fail(e);
  }
}
