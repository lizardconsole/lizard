import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserConnPref, setUserConnPref } from "@/lib/metadata/store";
import { requireUser, requireAllReadable } from "@/lib/auth/session";

const getQuery = createSearchParams({
  connection: z.string().min(1),
  key: z.string().min(1),
});

export const GET = handler.schema(getQuery, async function GET(_, qs) {
  const { connection: connectionId, key } = qs;
  const user = await requireUser();
  await requireAllReadable([connectionId]);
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
  const user = await requireUser();
  await requireAllReadable([body.connectionId]);
  await setUserConnPref(user.id, body.connectionId, body.key, body.value);
  return { saved: true };
});
