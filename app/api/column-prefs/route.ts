import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserColumnPrefs, setUserColumnPrefs } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connectionId: z.string().min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
});

export const GET = handler.schema(getQuery, async function GET(_req, { connectionId, schema, table }) {
  const user = await permission();
  return await getUserColumnPrefs(user.id, connectionId, schema, table);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    schema: z.string().min(1),
    table: z.string().min(1),
    columns: z.array(z.object({ column: z.string().min(1), hidden: z.boolean() })).min(1),
  }),
);

export const POST = handler.schema(getBody, async function POST(_req, body) {
  const user = await permission();
  await setUserColumnPrefs(user.id, body.connectionId, body.schema, body.table, body.columns);
  return { saved: true };
});
