import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getCatalog } from "@/lib/introspect/catalog";
import { requireUser, requireAllReadable } from "@/lib/auth/session";
import { createSearchSession } from "@/lib/data/global-search";

// One connection per session, required. This used to resolve search targets
// across the *entire* registry, which at a database per microservice meant
// introspecting a thousand hosts before the search box was usable at all.
// The Explore UI has always had a connection picker; it just applied it
// client-side to results that had already been fetched from everywhere.
// Now it scopes the scan itself, and "All connections" is gone rather than
// silently returning whatever the deadline happened to reach.
const bodySchema = z.object({ connection: z.string().min(1) });

// POST — called when the Explore search tab mounts and whenever the selected
// connection changes. Resolves which of that connection's tables aren't
// excluded via table_overrides.searchable=false and caches the list
// server-side under a fresh session id, so GET /api/explore?q=&sessionId=
// doesn't re-resolve it on every keystroke of the same session.
export async function POST(req: Request) {
  try {
    await requireUser();
    const { connection } = bodySchema.parse(await req.json());
    // The catalog is keyed by connection *name* with no permission opinion of
    // its own, so authorize before introspecting — otherwise an unreadable
    // name still leaks its schema through scannedTables and, later, hits.
    await requireAllReadable([connection]);
    const catalog = await getCatalog({ scope: [connection] });
    return ok(createSearchSession(catalog.connections));
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
