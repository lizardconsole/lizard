import { z } from "zod";
import { handler, createSearchParams } from "@/lib/handler";
import { listUserTableViews } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connectionId: z.string().min(1),
  schema: z.string().nullable().default(null),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission();
  const views = await listUserTableViews(user.id, { connectionId: query.connectionId, schema: query.schema });
  return Object.fromEntries(views.map((v) => [v.table, v.view]));
});
