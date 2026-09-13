import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { listTeamTags } from "@/lib/auth/store";

export async function GET() {
  try {
    await requireAdmin();
    return ok(listTeamTags());
  } catch (e) {
    return fail(e);
  }
}
