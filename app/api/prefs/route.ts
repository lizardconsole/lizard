import { z } from "zod";
import { handler, createSearchParams, createBody } from "@/lib/handler";
import { getUserPrefs, setUserPrefs } from "@/lib/metadata/prefs";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({ key: z.string().min(1) });

export const GET = handler(getQuery, async function GET(_req, { key }) {
  const user = await permission();
  const [value] = await getUserPrefs(user.id, [key]);
  return value ?? null;
});

const getBody = createBody(
  z.object({
    key: z.string().min(1),
    value: z.unknown(),
  }),
);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission();
  await setUserPrefs(user.id, [body]);
  return { saved: true };
});
