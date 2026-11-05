import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { setExploreViewPinned } from "@/lib/metadata/explore-views";
import { permission } from "@/lib/auth/permission";
import { findVisibleView } from "../../visible-view";

const bodySchema = z.object({ pinned: z.boolean() });

export async function PATCH(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const view = await findVisibleView(user, (await params).id);
    const { pinned } = bodySchema.parse(await req.json());
    await setExploreViewPinned(user.id, view.id, pinned);
    return ok({ pinned });
  } catch (e) {
    return fail(e);
  }
}
