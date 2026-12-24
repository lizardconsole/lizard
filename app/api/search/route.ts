import { z } from "zod";
import type { ConnectionConfig } from "@/lib/types";
import { createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { getConnections } from "@/lib/metadata/store";
import { listConnectionOptions } from "@/lib/metadata/connection";
import { listUserTableViews } from "@/lib/metadata/prefs";
import { runTableSearch, tableViewKey, type TableSearchResponse } from "@/lib/data/table-search";
import { PAGE_MAX_SIZE } from "@/config";

const getQuery = createSearchParams({
  q: z.string().trim().default(""),
  connection: z.string().trim().toLowerCase().default(""),
  schema: z.string().nullable().default(null),
});

export const GET = handler(getQuery, async function GET(_req, { q, connection: connectionPrefix, schema }) {
  const user = await permission();
  if (q.length < 2 && !connectionPrefix) return { hits: [], scannedConnections: 0, truncated: false } satisfies TableSearchResponse;

  const { rows, total } = await listConnectionOptions({ user, q: undefined, namePrefix: connectionPrefix, tags: [], limit: PAGE_MAX_SIZE });
  const conns = (await getConnections(rows.map((c) => c.id))).filter((c): c is ConnectionConfig => c !== null);

  const saved = await listUserTableViews(user.id);
  const views = new Map(saved.map((v) => [tableViewKey(v.connectionId, v.schema, v.table), v.view]));
  const result = await runTableSearch(conns, { q, schema, views });
  return { ...result, truncated: total > rows.length } satisfies TableSearchResponse;
});
