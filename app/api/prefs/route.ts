import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserPref, setUserPref } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

const getQuery = createSearchParams({ key: z.string().min(1) });

export const GET = handler.schema(getQuery, async function GET(_req, { key }) {
  const user = await requireUser();
  return await getUserPref(user.id, key);
});

const getBody = createBody(
  z.object({
    key: z.string().min(1),
    value: z.unknown(),
  }),
);

export const POST = handler.schema(getBody, async function POST(_req, body) {
  const user = await requireUser();
  await setUserPref(user.id, body.key, body.value);
  return { saved: true };
});
