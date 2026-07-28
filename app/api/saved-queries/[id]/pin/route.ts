import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getSavedQueryOwner, setSavedQueryPinned } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

// Pinning is a personal preference — any authenticated user can pin a saved
// query they can see for their own sidebar, hence requireUser not requireEditor.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    if (getSavedQueryOwner(id) === null) return fail(new Error("Saved query not found"));
    const { pinned } = z.object({ pinned: z.boolean() }).parse(await req.json());
    setSavedQueryPinned(user.id, id, pinned);
    return ok({ pinned });
  } catch (e) {
    return fail(e);
  }
}
