import { ok, fail } from "@/lib/api";
import { deleteSavedQuery, getSavedQuery, getSavedQueryOwner, listPinnedSavedQueryIds } from "@/lib/metadata/store";
import { requireUser, AuthError } from "@/lib/auth/session";

// Fetch one saved query directly — used to replay a specific query (e.g.
// Explore's ?savedQuery=<id> deep link, or /queries' Run action) without
// pulling the whole list just to find one.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const sq = getSavedQuery(user.id, id);
    if (!sq) return fail(new Error("Saved query not found"));
    return ok({ ...sq, pinned: listPinnedSavedQueryIds(user.id).has(sq.id) });
  } catch (e) {
    return fail(e);
  }
}

// A saved query may be deleted by its owner or an admin — was previously
// wide open to any logged-in user, matching saved_queries' original lack of
// an owner column at all.
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const owner = getSavedQueryOwner(id);
    if (owner === null) return ok({ deleted: true });
    if (owner !== user.id && user.role !== "admin") {
      throw new AuthError("You can only delete your own saved queries", 403);
    }
    deleteSavedQuery(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
