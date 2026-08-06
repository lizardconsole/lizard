import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getCatalog } from "@/lib/introspect/catalog";
import { requireUser, requireAllReadable } from "@/lib/auth/session";
import { runGlobalSearch } from "@/lib/data/global-search";

// Scoped to one connection, required — see ./session/route.ts for why the
// fleet-wide form is gone. `sessionId` is the fast path (targets already
// resolved when the tab mounted); without a live one, the scan is resolved
// fresh for this connection alone rather than for the whole registry.
const querySchema = z.object({
  q: z.string(),
  connection: z.string().min(1),
  sessionId: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    await requireUser();
    const url = new URL(req.url);
    const { q, connection, sessionId } = querySchema.parse({
      q: url.searchParams.get("q")?.trim() ?? "",
      connection: url.searchParams.get("connection") ?? "",
      sessionId: url.searchParams.get("sessionId") ?? undefined,
    });
    if (q.length < 2) return ok({ hits: [], scannedTables: 0, skippedTables: 0, partial: false });

    await requireAllReadable([connection]);
    // With a live session the resolved targets are already cached, so this
    // costs nothing; it's the fallback path (expired/unknown session) that
    // needs a catalog, and it gets exactly one connection's.
    const catalog = await getCatalog({ scope: [connection] });

    // Propagates cancellation: the client aborts the previous fetch as soon
    // as a new keystroke (or navigation) supersedes it, which surfaces here as
    // req.signal.
    const result = await runGlobalSearch(catalog.connections, q, sessionId, undefined, req.signal);
    return ok(result);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
