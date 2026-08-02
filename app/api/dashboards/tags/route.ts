import { ok, fail } from "@/lib/api";
import { listDashboardTags } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

// Tag vocabulary for the page library's filter facets and the save dialog's
// suggestions. Served from the tag index rather than derived from a page
// list, so the facets don't shrink to whatever happened to be on the current
// page of results — the same reason connections have their own tags route.
export async function GET() {
  try {
    await requireUser();
    return ok(listDashboardTags());
  } catch (e) {
    return fail(e);
  }
}
