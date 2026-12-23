import { z } from "zod";
import { createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { listConnections, listUserTableViews } from "@/lib/metadata/store";
import { runTableSearch, tableViewKey } from "@/lib/data/table-search";

const getQuery = createSearchParams({
  q: z.string().trim().default(""),
  connection: z.string().trim().toLowerCase().default(""),
  schema: z.string().nullable().default(null),
});

export const GET = handler(getQuery, async function GET(_req, { q, connection: connectionPrefix, schema }) {
  const user = await permission();
  if (q.length < 2 && !connectionPrefix) return { hits: [], scannedConnections: 0 };

  const readable = await readableConnectionIds(user);
  let conns = (await listConnections()).filter((c) => !c.disabled);
  if (readable !== "all") conns = conns.filter((c) => readable.has(c.id));
  if (connectionPrefix) conns = conns.filter((c) => c.name.toLowerCase().startsWith(connectionPrefix));

  const saved = await listUserTableViews(user.id);
  const views = new Map(saved.map((v) => [tableViewKey(v.connectionId, v.schema, v.table), v.view]));
  return await runTableSearch(conns, { q, schema, views });
});
