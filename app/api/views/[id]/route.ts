import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { getSavedView, getSavedViewOwner, deleteSavedView, patchSavedViewConfig } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";
import { savedViewConfigSchema } from "@/lib/schemas/saved-view";

const getRouteParams = createParams({ id: z.string() });

export const DELETE = handler(getRouteParams, async function DELETE(_req, { id }) {
  const user = await permission();
  const owner = await getSavedViewOwner(id);
  if (owner === null) return { deleted: true };
  if (owner !== user.id && !user.isAdmin) abort.forbidden("You can only delete your own views");
  await deleteSavedView(id);
  return { deleted: true };
});

const getBody = createBody(z.object({ config: savedViewConfigSchema.partial() }));

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { id }) {
  const user = await permission();
  const existing = await getSavedView(id);
  abort.assert(existing, "No such view");
  const isOwner = user.isAdmin || (await getSavedViewOwner(id)) === user.id;
  if (!existing.config.builtIn && !isOwner) abort.forbidden("You can only edit your own views");
  if (existing.config.builtIn && body.config.builtIn === false && !isOwner) {
    abort.forbidden("Only the owner can turn a built-in view back into a personal view");
  }
  if (existing.config.builtIn || body.config.builtIn) await permission.metadata(existing.connectionId);
  return await patchSavedViewConfig(id, body.config);
});
