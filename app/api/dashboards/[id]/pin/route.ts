import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { getDashboard, setDashboardPinned } from "@/lib/metadata/dashboard";
import { canAccessDashboard } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const getBody = createBody(z.object({ pinned: z.boolean() }));
const getRouteParams = createParams({ id: z.string() });

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, { pinned }, { id }) {
  const user = await permission();
  const dash = await getDashboard(id);
  abort.assert(dash, "Dashboard not found");
  if (!(await canAccessDashboard(user, dash))) abort.forbidden("You do not have access to this dashboard");
  await setDashboardPinned(user.id, id, pinned);
  return { pinned };
});
