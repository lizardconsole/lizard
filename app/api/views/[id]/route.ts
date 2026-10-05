import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getSavedView, getSavedViewOwner, deleteSavedView, patchSavedViewConfig } from "@/lib/metadata/store";
import { requireUser, requireConnectionAccess, AuthError } from "@/lib/auth/session";
import { savedViewConfigSchema } from "@/lib/schemas/saved-view";

type Params = ParamsProps<IdParams>;

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const owner = await getSavedViewOwner(id);
    if (owner === null) return ok({ deleted: true });
    if (owner !== user.id && user.role !== "admin") {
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
    const { id } = await params;
    const existing = await getSavedView(id);
    if (!existing) return fail(new Error("No such view"));
    if (existing.config.builtIn) {
      await requireConnectionAccess(existing.connectionId, "write");
    } else {
      const user = await requireUser();
      const owner = await getSavedViewOwner(id);
      if (owner !== user.id && user.role !== "admin") {
        throw new AuthError("You can only edit your own views", 403);
      }
    }
    const body = patchSchema.parse(await req.json());
    const updated = await patchSavedViewConfig(id, body.config);
    return ok(updated);
  } catch (e) {
    return fail(e);
  }
}
