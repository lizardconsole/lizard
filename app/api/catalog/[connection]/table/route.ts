import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { loadTableDetail } from "@/lib/introspect/schema-detail";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
});

const getRouteParams = createParams({ connection: z.string() });

export const GET = handler(getQuery, getRouteParams, async function GET(_req, { schema, table }, { connection }) {
  const user = await permission();
  return await loadTableDetail(user, connection, schema, table);
});
