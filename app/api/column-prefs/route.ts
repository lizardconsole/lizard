import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserColumnPrefs, setUserColumnPrefs } from "@/lib/metadata/prefs";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connectionId: z.string().min(1),
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission();
  return await getUserColumnPrefs(user.id, query);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    schema: z.string().nullable().default(null),
    table: z.string().min(1),
    columns: z.array(z.object({ column: z.string().min(1), hidden: z.boolean() })).min(1),
  }),
);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission();
  await setUserColumnPrefs(user.id, body, body.columns);
  return { saved: true };
});
