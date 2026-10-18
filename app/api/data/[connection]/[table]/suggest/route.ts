import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { columnSuggestions } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import { cached, hashKey } from "@/lib/cache";
import { DISTINCT_VALUES_TTL_SECONDS } from "../distinct-values-cache";

type Params = ParamsProps<ConnectionTableParams>;

const getQuery = createSearchParams({
  schema: z.string().optional(),
  column: z.string().optional(),
  mode: z.string().optional(),
  limit: z.coerce.number().optional().catch(undefined),
  q: z.string().default(""),
});

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const query = getQuery(req);
    if (!query.column) return fail(new Error("column query param is required"));
    const mode = query.mode === "prefix" ? "prefix" : "contains";
    const column = query.column;
    const options = await cached(
      ["column-suggest", hashKey(connection, query.schema ?? null, table, column, query.q, mode, query.limit ?? null)],
      () => columnSuggestions(connection, query.schema, table, column, query.q, { mode, limit: query.limit, signal: req.signal }),
      { ttl: DISTINCT_VALUES_TTL_SECONDS },
    );
    return ok(options);
  } catch (e) {
    return fail(e);
  }
}
