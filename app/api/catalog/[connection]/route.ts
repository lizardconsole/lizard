import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { loadSchemaDetail } from "@/lib/introspect/schema-detail";
import { permission } from "@/lib/auth/permission";

const getRouteParams = createParams({ connection: z.string() });

const getQuery = createSearchParams({ schema: z.string().nullable().default(null) });

export const GET = handler(getRouteParams, getQuery, async function GET(_req, { connection }, { schema }) {
  const user = await permission();
  return loadSchemaDetail(user, connection, schema);
});
