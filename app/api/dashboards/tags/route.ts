import { ok, fail } from "@/lib/api";
import { listDashboardTags } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

export async function GET() {
  try {
    await requireUser();
    return ok(listDashboardTags());
  } catch (e) {
    return fail(e);
  }
}
