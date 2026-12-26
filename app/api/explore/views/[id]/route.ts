import { z } from "zod";
import { createBody, createParams, handler } from "@/lib/handler";
import { deleteExploreView, updateExploreView } from "@/lib/metadata/views";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { permission } from "@/lib/auth/permission";
import { assertViewOwner, findVisibleView } from "../visible-view";

const getRouteParams = createParams({ id: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { id }) {
  const user = await permission();
  const view = await findVisibleView(user, id);
  await permission.connections(view.connections);
  return view;
});

const getBody = createBody(
  z.object({
    name: z.string().trim().min(1).max(120).optional(),
    shared: z.boolean().optional(),
    connections: z.array(z.string()).min(1).optional(),
    tags: z.array(z.string()).optional(),
    spec: blockSpecSchema.optional(),
  }),
);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { id }) {
  const user = await permission();
  const view = await findVisibleView(user, id);
  assertViewOwner(user, view);
  if (body.connections || body.spec) await permission.connections(body.connections ?? view.connections);
  return await updateExploreView(view, body, user.id);
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { id }) {
  const user = await permission();
  const view = await findVisibleView(user, id);
  assertViewOwner(user, view);
  await deleteExploreView(view.id);
  return { deleted: true };
});
