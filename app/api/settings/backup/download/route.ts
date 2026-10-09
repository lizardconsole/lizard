import { ok, fail } from "@/lib/api";
import { requireBackupAdmin } from "../access";

export async function POST() {
  try {
    await requireBackupAdmin();
    return ok({});
  } catch (e) {
    return fail(e);
  }
}
