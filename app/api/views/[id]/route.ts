import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getSavedView, getSavedViewOwner, deleteSavedView, patchSavedViewConfig } from "@/lib/metadata/store";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { savedViewConfigSchema } from "@/lib/schemas/saved-view";

type Params = ParamsProps<IdParams>;

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const owner = await getSavedViewOwner(id);
    if (owner === null) return ok({ deleted: true });
    if (owner !== user.id && !user.isAdmin) {
      throw new AuthError("You can only delete your own views", 403);
    }
    await deleteSavedView(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}

const patchSchema = z.object({ config: savedViewConfigSchema.partial() });

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const existing = await getSavedView(id);
    if (!existing) return fail(new Error("No such view"));
    const body = patchSchema.parse(await req.json());
    const isOwner = user.isAdmin || (await getSavedViewOwner(id)) === user.id;
    if (!existing.config.builtIn && !isOwner) {
      throw new AuthError("You can only edit your own views", 403);
    }
    if (existing.config.builtIn && body.config.builtIn === false && !isOwner) {
      throw new AuthError("Only the owner can turn a built-in view back into a personal view", 403);
    }
    if (existing.config.builtIn || body.config.builtIn) await permission.metadata(existing.connectionId);
    const updated = await patchSavedViewConfig(id, body.config);
    return ok(updated);
  } catch (e) {
    return fail(e);
  }
}
