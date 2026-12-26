import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { referenceOptions } from "@/app/api/data/crud";
import { permission } from "@/lib/auth/permission";

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  column: z.string().min(1),
  q: z.string().default(""),
});

export const GET = handler(getRouteParams, getQuery, async function GET(req, { connection, table }, { schema, column, q }) {
  await permission.connection(connection, "read");
  return referenceOptions(connection, schema, table, column, q, { signal: req.signal });
});
