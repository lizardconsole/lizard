import { ok, fail } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { listTeamTags } from "@/lib/auth/store";

// Tag vocabulary for the Teams tab's create form and any future filter facet
// — same reasoning as /api/connections/tags and /api/dashboards/tags. Admin
// only, since team management itself is admin only.
export async function GET() {
  try {
    await requireAdmin();
    return ok(listTeamTags());
  } catch (e) {
    return fail(e);
  }
}
