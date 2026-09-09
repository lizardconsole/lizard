import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getAuditPage, getAuditQuery } from "./query";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const query = getAuditQuery(new URL(req.url));
    const { rows, total } = await getAuditPage(user, query);
    return ok(rows, total != null ? { headers: { "X-Total-Count": String(total) } } : undefined);
  } catch (e) {
    return fail(e);
  }
}
