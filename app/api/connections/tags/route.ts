import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listConnectionTags } from "@/lib/metadata/store";

export async function GET() {
  try {
    await requireUser();
    return ok(listConnectionTags());
  } catch (e) {
    return fail(e);
  }
}
