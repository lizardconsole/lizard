import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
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

// Autocomplete suggestions: GET ?column=<column>&q=<search>&mode=<contains|prefix>&limit=<n>
// — distinct existing values of that column, for the "autocomplete" widget.
// mode=prefix is the filter panel's indexed "is" autocomplete (see
// columnSuggestions in app/api/data/crud.ts) — omit for the default contains match.
// limit defaults to 20 (autocomplete-as-you-type); the customize page's
// "auto-fill options from data" button passes a much higher one.
export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const query = getQuery(new URL(req.url));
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
