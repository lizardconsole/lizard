import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { listConnections } from "@/lib/metadata/store";
import { runTableSearch } from "@/lib/data/table-search";

const getQuery = createSearchParams({
  q: z.string().trim().default(""),
  connection: z.string().trim().toLowerCase().default(""),
  schema: z.string().trim().default(""),
});

export async function GET(req: Request) {
  try {
    const user = await permission();
    const { q, connection: connectionPrefix, schema } = getQuery(req);

    if (q.length < 2 && !connectionPrefix) return ok({ hits: [], scannedConnections: 0 });

    const readable = await readableConnectionIds(user);
    let conns = (await listConnections()).filter((c) => !c.disabled);
    if (readable !== "all") conns = conns.filter((c) => readable.has(c.id));
    if (connectionPrefix) conns = conns.filter((c) => c.name.toLowerCase().startsWith(connectionPrefix));

    const result = await runTableSearch(conns, { q, schema: schema || undefined });
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
