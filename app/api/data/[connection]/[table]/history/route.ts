import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { json } from "@/lib/zod";
import { listHistoryForTable, listHistoryForRow } from "@/app/api/data/crud";
import { permission } from "@/lib/auth/permission";

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  pk: json(z.record(z.string(), z.unknown())).optional(),
});

export const GET = handler(getRouteParams, getQuery, async function GET(req, { connection, table }, { schema, pk }) {
  await permission.connection(connection, "read");
  const revisions = pk
    ? await listHistoryForRow(connection, schema, table, pk, { signal: req.signal })
    : await listHistoryForTable(connection, schema, table, undefined, { signal: req.signal });
  return { revisions };
});
