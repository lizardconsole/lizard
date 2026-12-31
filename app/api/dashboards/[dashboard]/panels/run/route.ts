import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { sse } from "@/lib/sse";
import { getDashboard } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";
import { QUERY_BATCH_MAX_SIZE } from "@/config";
import { variableValuesSchema } from "@/lib/schemas/dashboard";
import { runPanels } from "../../../run";

const getBody = createBody(
  z.object({
    panels: z.array(z.string().min(1)).min(1).max(QUERY_BATCH_MAX_SIZE),
    variables: variableValuesSchema,
  }),
);

const getRouteParams = createParams({ dashboard: z.string() });

export const POST = handler(getBody, getRouteParams, async function POST(req, body, { dashboard }) {
  const user = await permission.dashboard(dashboard);
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  return sse(runPanels(user, dash, { panelIds: body.panels, values: body.variables, signal: req.signal }));
});
