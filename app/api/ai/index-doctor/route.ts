import { z } from "zod";
import { abort, createBody, handler } from "@/lib/handler";
import { sse } from "@/lib/sse";
import { filterReadablePanels } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { getDashboard } from "@/lib/metadata/dashboard";
import { guardStream } from "../sse";
import { analyzeDashboardIndexes } from "./analyze";

const getBody = createBody(
  z.object({
    dashboardId: z.string().min(1),
  }),
);

export const maxDuration = 300;

export const POST = handler(getBody, async function POST(req, { dashboardId }) {
  const user = await permission.dashboard(dashboardId);
  const dashboard = await getDashboard(dashboardId);
  abort.assert(dashboard, "Dashboard not found");
  const readable = await filterReadablePanels(user, dashboard);
  return sse(guardStream(analyzeDashboardIndexes(readable, user, req.signal)));
});
