import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { resolveTable } from "@/app/api/data/crud";
import { permission } from "@/lib/auth/permission";
import { sse } from "@/lib/sse";
import { tableBus } from "@/lib/table-bus";
import { canonicalPkKey } from "@/lib/data/pk-key";

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  pk: z.string().optional(),
});

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const GET = handler(getQuery, getRouteParams, async function GET(req, { schema, pk: pkParam }, { connection, table }) {
  await permission.connection(connection, "read");
  const { conn, table: resolved } = await resolveTable(connection, schema, table);
  const pkKey = pkParam ? canonicalPkKey(JSON.parse(pkParam)) : undefined;
  return sse(tableBus.of({ connectionId: conn.id, schema: resolved.schema, table }, { pkKey, signal: req.signal }));
});
