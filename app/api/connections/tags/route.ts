import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listConnectionTags } from "@/lib/metadata/store";

// Every tag in use across the registry — the suggestion list when editing a
// connection's tags, and the facet list when filtering. Served from the
// in-memory tag index (see listConnectionTags), so it's a map read rather than
// a scan of the registry.
//
// Not scoped to the caller's readable connections: a tag is a label, not data,
// and scoping the suggestions would make the list shift between users for no
// security gain — what a tag actually resolves to is still access-checked on
// /api/connections.
export async function GET() {
  try {
    await requireUser();
    return ok(listConnectionTags());
  } catch (e) {
    return fail(e);
  }
}
