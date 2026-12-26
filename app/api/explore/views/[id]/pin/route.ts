import { z } from "zod";
import { createBody, createParams, handler } from "@/lib/handler";
import { setExploreViewPinned } from "@/lib/metadata/views";
import { permission } from "@/lib/auth/permission";
import { findVisibleView } from "../../visible-view";

const getBody = createBody(z.object({ pinned: z.boolean() }));
const getRouteParams = createParams({ id: z.string() });

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, { pinned }, { id }) {
  const user = await permission();
  const view = await findVisibleView(user, id);
  await setExploreViewPinned(user.id, view.id, pinned);
  return { pinned };
});
