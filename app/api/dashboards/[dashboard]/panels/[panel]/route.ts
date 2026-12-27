import { z } from "zod";
import { abort, createParams, handler } from "@/lib/handler";
import { getPanel } from "@/lib/metadata/dashboard";
import { assertCanReadPanels } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const getRouteParams = createParams({ dashboard: z.string(), panel: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, params) {
  const user = await permission.dashboard(params.dashboard, "edit");
  const panel = await getPanel(params.dashboard, params.panel);
  abort.assert(panel, "Panel not found");
  await assertCanReadPanels(user, [panel]);
  return panel;
});
