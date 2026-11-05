import { ok, fail } from "@/lib/api";
import { listConnectionOptions } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds, canWrite } from "@/lib/auth/store";
import { toConnectionOption } from "@/lib/metadata/connection-option";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";

export async function GET(req: Request) {
  try {
    const user = await permission();
    const readable = await readableConnectionIds(user);
    const url = new URL(req.url);

    const q = url.searchParams.get("q") ?? undefined;
    const tags = url.searchParams.getAll("tags").filter(Boolean);
    const limit = Math.min(PAGE_MAX_SIZE, Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_PAGE_SIZE));

    const { rows, total } = await listConnectionOptions({ q, tags, readable, limit });
    const page = await Promise.all(rows.map(async (c) => toConnectionOption(c, await canWrite(user, c.id))));
    return ok(page, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}
