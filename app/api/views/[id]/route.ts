import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getSavedView, getSavedViewOwner, deleteSavedView, patchSavedViewConfig } from "@/lib/metadata/store";
import { requireUser, requireEditor, AuthError } from "@/lib/auth/session";
import { configSchema } from "../route";

type Params = { params: Promise<{ id: string }> };

// A saved view may be deleted by its owner or an admin.
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const owner = getSavedViewOwner(id);
    if (owner === null) return ok({ deleted: true });
    if (owner !== user.id && user.role !== "admin") {
      throw new AuthError("You can only delete your own views", 403);
    }
    deleteSavedView(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}

const patchSchema = z.object({ config: configSchema.partial() });

// Merges `config` into the view's existing one — used for hide/unhide (real
// or built-in-override rows) and the settings row's maxInlineViews.
//
// Permission differs by what the row actually represents: a built-in-view
// override or the per-table settings row (config.builtIn) is shared,
// table-wide configuration — like table_overrides, any editor may change it,
// not just whoever happened to create the row when it was first touched. A
// real user-created saved view keeps the same "owner or admin" rule DELETE
// already uses.
export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const existing = getSavedView(id);
    if (!existing) return fail(new Error("No such view"));
    if (existing.config.builtIn) {
      await requireEditor();
    } else {
      const user = await requireUser();
      const owner = getSavedViewOwner(id);
      if (owner !== user.id && user.role !== "admin") {
        throw new AuthError("You can only edit your own views", 403);
      }
    }
    const body = patchSchema.parse(await req.json());
    const updated = patchSavedViewConfig(id, body.config);
    return ok(updated);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
