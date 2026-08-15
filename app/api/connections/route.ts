import { ok, fail } from "@/lib/api";
import { listConnectionOptions } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";
import { readableConnectionIds, canWrite } from "@/lib/auth/store";
import { toConnectionOption } from "@/lib/metadata/connection-option";
import { DEFAULT_CONNECTION_PAGE, MAX_CONNECTION_PAGE } from "@/config";

// The connection list, bounded and searchable. Full management (credentials,
// enable/disable) lives at /api/settings/connections.
//
// This replaced /api/catalog, which answered the same question by returning
// every readable connection with no limit — and built each row through
// rowToConnection, decrypting both stored passwords per connection to produce
// a payload that carried neither. Callers that need *one* connection by name
// use ./[name] rather than searching a page of this.
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const readable = readableConnectionIds(user);
    const url = new URL(req.url);

    const q = url.searchParams.get("q") ?? undefined;
    // Repeatable: ?tags=prod&tags=eu narrows to connections carrying both.
    const tags = url.searchParams.getAll("tags").filter(Boolean);
    const limit = Math.min(
      MAX_CONNECTION_PAGE,
      Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_CONNECTION_PAGE),
    );

    // Search, tag narrowing and the readable set are all applied in SQL, so
    // `total` counts what this user can actually see and the page is full
    // whenever more rows exist. This used to filter by `readable` after the
    // LIMIT, which meant a user granted 3 of 1000 connections was served a
    // page of rows they couldn't see and shown an empty list.
    const { rows, total } = listConnectionOptions({ q, tags, readable, limit });
    const page = rows.map((c) => toConnectionOption(c, canWrite(user, c.id)));
    return ok(page, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}
