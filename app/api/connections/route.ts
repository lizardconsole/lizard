import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { listConnectionOptions, toConnectionOption } from "@/lib/metadata/connection";
import { pageLimit } from "@/config";

export async function GET(req: Request) {
  try {
    const user = await permission();
    const url = new URL(req.url);

    const q = url.searchParams.get("q") ?? undefined;
    const tags = url.searchParams.getAll("tags").filter(Boolean);
    const limit = pageLimit(Number(url.searchParams.get("limit")));

    const { rows, total } = await listConnectionOptions({ user, q, tags, limit });
    const page = rows.map((c) => toConnectionOption(c, c.actorCanWrite));
    return ok(page, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}
