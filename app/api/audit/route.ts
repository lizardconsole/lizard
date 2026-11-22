import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { getAuditPage, getAuditQuery } from "./query";

export async function GET(req: Request) {
  try {
    const user = await permission.anyTeam("manager");
    const query = getAuditQuery(req);
    const { rows, total } = await getAuditPage(user, query);
    return ok(rows, total != null ? { headers: { "X-Total-Count": String(total) } } : undefined);
  } catch (e) {
    return fail(e);
  }
}
