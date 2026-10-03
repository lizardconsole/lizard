import { z } from "zod";
import { handler, createSearchParams, createBody, abort } from "@/lib/handler";
import { getUserTablePrefs, setUserTablePref } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

const getQuery = createSearchParams({
  connectionId: z.string().optional(),
  schema: z.string().optional(),
  table: z.string().optional(),
});

export const GET = handler.schema(getQuery, async function GET(_req, query) {
  const user = await requireUser();
  if (!query.connectionId || !query.schema || !query.table) {
    abort.badRequest("connectionId, schema and table are required");
  }
  return await getUserTablePrefs(user.id, query.connectionId, query.schema, query.table);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    schema: z.string().min(1),
    table: z.string().min(1),
    key: z.string().min(1),
    value: z.unknown(),
  }),
);

export const POST = handler.schema(getBody, async function POST(_req, body) {
  const user = await requireUser();
  await setUserTablePref(user.id, body.connectionId, body.schema, body.table, body.key, body.value);
  return { saved: true };
});
