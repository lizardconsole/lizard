import { z } from "zod";
import { createBody, handler } from "@/lib/handler";
import { getCatalog } from "@/lib/introspect/catalog";
import { permission } from "@/lib/auth/permission";
import { createSearchSession } from "@/lib/data/global-search";

const getBody = createBody(z.object({ connection: z.string().min(1) }));

export const POST = handler(getBody, async function POST(req, { connection }) {
  await permission();
  await permission.connections([connection]);
  const catalog = await getCatalog({ connections: [connection], signal: req.signal });
  return await createSearchSession(catalog.connections);
});
