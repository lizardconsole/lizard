import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserConnPref, setUserConnPref } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connection: z.string().min(1),
  key: z.string().min(1),
});

export const GET = handler.schema(getQuery, async function GET(_, qs) {
  const { connection: connectionId, key } = qs;
  const user = await permission();
  await permission.connections([connectionId]);
  return await getUserConnPref(user.id, connectionId, key);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    key: z.string().min(1),
    value: z.unknown(),
  }),
);

export const POST = handler.schema(getBody, async function POST(_, body) {
  const user = await permission();
  await permission.connections([body.connectionId]);
  await setUserConnPref(user.id, body.connectionId, body.key, body.value);
  return { saved: true };
});
