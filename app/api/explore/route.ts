import { z } from "zod";
import { createSearchParams, handler } from "@/lib/handler";
import { getCatalog } from "@/lib/introspect/catalog";
import { permission } from "@/lib/auth/permission";
import { runGlobalSearch } from "@/lib/data/global-search";

const getQuery = createSearchParams({
  q: z.string().trim().default(""),
  connection: z.string().min(1),
  sessionId: z.string().optional(),
});

export const GET = handler(getQuery, async function GET(req, { q, connection, sessionId }) {
  await permission();
  if (q.length < 2) return { hits: [], scannedTables: 0, skippedTables: 0, partial: false };

  await permission.connections([connection]);
  const catalog = await getCatalog({ connections: [connection], signal: req.signal });
  return await runGlobalSearch(catalog.connections, q, sessionId, undefined, req.signal);
});
