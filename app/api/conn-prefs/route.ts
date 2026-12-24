import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserConnPrefs, setUserConnPrefs } from "@/lib/metadata/prefs";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connection: z.string().min(1),
  key: z.string().min(1),
});

export const GET = handler(getQuery, async function GET(_, qs) {
  const { connection: connectionId, key } = qs;
  const user = await permission();
  await permission.connections([connectionId]);
  const [value] = await getUserConnPrefs(user.id, connectionId, [key]);
  return value ?? null;
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    key: z.string().min(1),
    value: z.unknown(),
  }),
);

export const POST = handler(getBody, async function POST(_, body) {
  const user = await permission();
  await permission.connections([body.connectionId]);
  await setUserConnPrefs(user.id, body.connectionId, [{ key: body.key, value: body.value }]);
  return { saved: true };
});
