import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { getCatalog } from "@/lib/introspect/catalog";
import { permission } from "@/lib/auth/permission";
import { runGlobalSearch } from "@/lib/data/global-search";

const getQuery = createSearchParams({
  q: z.string().trim().default(""),
  connection: z.string().min(1),
  sessionId: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    await permission();
    const { q, connection, sessionId } = getQuery(req);
    if (q.length < 2) return ok({ hits: [], scannedTables: 0, skippedTables: 0, partial: false });

    await permission.connections([connection]);
    const catalog = await getCatalog({ scope: [connection], signal: req.signal });

    const result = await runGlobalSearch(catalog.connections, q, sessionId, undefined, req.signal);
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
