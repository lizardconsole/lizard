import { fileURLToPath } from "node:url";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { DATA_ROOT } from "@/config";

export async function GET() {
  try {
    await permission.admin();
    return ok({ root: DATA_ROOT ? fileURLToPath(DATA_ROOT) : null });
  } catch (e) {
    return fail(e);
  }
}
