import { z } from "zod";
import { createBody, createParams, handler } from "@/lib/handler";
import { setDashboardPinned } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";

const getBody = createBody(z.object({ pinned: z.boolean() }));
const getRouteParams = createParams({ dashboard: z.string() });

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, { pinned }, { dashboard }) {
  const user = await permission.dashboard(dashboard);
  await setDashboardPinned(user.id, dashboard, pinned);
  return { pinned };
});
