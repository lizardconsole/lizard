import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { getUserTablePrefs, setUserTablePref } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

const getQuery = createSearchParams({
  connectionId: z.string().optional(),
  schema: z.string().optional(),
  table: z.string().optional(),
});

// Generic per-user, per-table preference blob (view type, group-by, ...) —
// one JSON object per table instead of a dedicated table+route per
// preference. GET returns the whole blob; POST upserts a single key.
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const query = getQuery(new URL(req.url));
    if (!query.connectionId || !query.schema || !query.table) {
      return fail(new Error("connectionId, schema and table are required"));
    }
    return ok(getUserTablePrefs(user.id, query.connectionId, query.schema, query.table));
  } catch (e) {
    return fail(e);
  }
}

const bodySchema = z.object({
  connectionId: z.string().min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
  key: z.string().min(1),
  value: z.unknown(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = bodySchema.parse(await req.json());
    setUserTablePref(user.id, body.connectionId, body.schema, body.table, body.key, body.value);
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
