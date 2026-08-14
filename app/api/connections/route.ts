import { ok, fail } from "@/lib/api";
import { listConnectionOptions } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { DEFAULT_CONNECTION_PAGE, MAX_CONNECTION_PAGE } from "@/config";

// Lean connection picker (id/name/engine/database, disabled excluded). Full
// management lives at /api/settings/connections.
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const readable = readableConnectionIds(user);
    const url = new URL(req.url);

    const q = url.searchParams.get("q") ?? undefined;
    const limit = Math.min(
      MAX_CONNECTION_PAGE,
      Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_CONNECTION_PAGE),
    );

    const { rows, total } = listConnectionOptions({ q, limit });
    const page = rows.filter((c) => readable === "all" || readable.has(c.id));
    return ok(page, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}
