import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { columnSuggestions } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = { params: Promise<{ connection: string; table: string }> };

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
    const options = await columnSuggestions(connection, query.schema, table, query.column, query.q, {
      mode,
      limit: query.limit,
      signal: req.signal,
    });
    return ok(options);
  } catch (e) {
    return fail(e);
  }
}
