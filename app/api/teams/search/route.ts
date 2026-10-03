import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { searchTeams } from "@/lib/auth/store";

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
    const found = await searchTeams(q, limit);
    return ok(found.map((t) => ({ id: t.id, name: t.name })));
  } catch (e) {
    return fail(e);
  }
}
