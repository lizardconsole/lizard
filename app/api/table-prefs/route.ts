import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserTablePrefs, setUserTablePrefs } from "@/lib/metadata/prefs";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connectionId: z.string().min(1),
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission();
  return await getUserTablePrefs(user.id, query);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    schema: z.string().nullable().default(null),
    table: z.string().min(1),
    key: z.string().min(1),
    value: z.unknown(),
  }),
);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission();
  await setUserTablePrefs(user.id, body, [{ key: body.key, value: body.value }]);
  return { saved: true };
});
