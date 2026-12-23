import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, createSearchParams, handler } from "@/lib/handler";
import { addExploreView, listExploreViews } from "@/lib/metadata/views";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { filterReadable } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connection: z.string().min(1).optional(),
});

export const GET = handler(getQuery, async function GET(_req, { connection }) {
  const user = await permission();
  return await filterReadable(user, await listExploreViews(user.id, connection));
});

const getBody = createBody(
  z.object({
    name: z.string().trim().min(1).max(120),
    shared: z.boolean().default(false),
    connections: z.array(z.string()).min(1),
    tags: z.array(z.string()).default([]),
    spec: blockSpecSchema,
  }),
);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission();
  await permission.connections(body.connections);
  const created = await addExploreView({ ownerId: user.id, ...body });
  return ok(created, { status: 201 });
});
