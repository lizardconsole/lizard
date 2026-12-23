import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { columnSuggestions } from "@/app/api/data/crud";
import { permission } from "@/lib/auth/permission";
import { cachedDistinctValues } from "@/lib/data/distinct-values-cache";

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  column: z.string().min(1),
  mode: z.string().optional(),
  limit: z.coerce.number().optional().catch(undefined),
  q: z.string().default(""),
});

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const GET = handler(getQuery, getRouteParams, async function GET(req, query, { connection, table }) {
  await permission.connection(connection, "read");
  const mode = query.mode === "prefix" ? "prefix" : "contains";
  const { column } = query;
  return await cachedDistinctValues(
    connection,
    table,
    ["column-suggest", query.schema ?? null, column, query.q, mode, query.limit ?? null],
    () => columnSuggestions(connection, query.schema, table, column, query.q, { mode, limit: query.limit, signal: req.signal }),
  );
});
