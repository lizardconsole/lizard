import type { ExploreView } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { getExploreView } from "@/lib/metadata/explore-views";
import { AuthError } from "@/lib/auth/session";
import { CrudError } from "@/lib/errors";

export async function findVisibleView(user: User, id: string): Promise<ExploreView> {
  const view = await getExploreView(id, user.id);
  if (!view || (!view.shared && view.ownerId !== user.id && user.role !== "admin")) throw new CrudError("Saved view not found", 404);
  return view;
}

export function assertViewOwner(user: User, view: ExploreView): void {
  if (view.ownerId !== user.id && user.role !== "admin") throw new AuthError("You can only change your own saved views", 403);
}
