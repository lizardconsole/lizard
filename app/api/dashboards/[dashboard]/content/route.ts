import type { DashboardDefinition } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { getDashboard, latestDashboardVersion } from "@/lib/metadata/dashboard";
import { panelSchema } from "@/lib/schemas/block-spec";
import { dashboardOptionsSchema, dashboardVariablesSchema } from "@/lib/schemas/dashboard";
import { permission } from "@/lib/auth/permission";
import { saveContent } from "../../save";

const getBody = createBody(
  z.object({
    name: z.string().min(1).optional(),
    refreshSeconds: z.number().nullable().optional(),
    variables: dashboardVariablesSchema.optional(),
    options: dashboardOptionsSchema.optional(),
    panels: z
      .array(z.object({ id: z.uuid() }).and(panelSchema))
      .refine((panels) => new Set(panels.map((p) => p.id)).size === panels.length, { message: "Panel ids must be unique" }),
    baseVersionId: z.number().int().nullable().optional(),
  }),
);

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  await permission.dashboard(dashboard, "edit");
  const version = await latestDashboardVersion(dashboard);
  const dash = await getDashboard(dashboard);
  abort.assert(dash, "Dashboard not found");
  const { panels, variables, options } = dash;
  return { panels, variables, options, versionId: version?.id ?? null } satisfies DashboardDefinition;
});

export const PUT = handler(getBody, getRouteParams, async function PUT(_req, body, { dashboard }) {
  await saveContent(dashboard, body);
  return { saved: true };
});
