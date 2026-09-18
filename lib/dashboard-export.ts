import { z } from "zod";
import type { BlockSpec, Dashboard, DashboardVariable } from "@/lib/types";
import type { DatetimeRange } from "@/lib/date-presets";
import { datetimeRangeSchema } from "@/lib/schemas/dashboard";

export interface DashboardExport {
  version: 1;
  name: string;
  refreshSeconds: number | null;
  showDatetime?: boolean;
  datetimeDefault?: DatetimeRange | null;
  variables: DashboardVariable[];
  panels: { spec: BlockSpec; x: number; y: number; w: number; h: number }[];
}

export function toDashboardExport(dash: Dashboard): DashboardExport {
  const exp: DashboardExport = {
    version: 1,
    name: dash.name,
    refreshSeconds: dash.refreshSeconds,
    variables: dash.variables,
    panels: dash.panels.map((p) => ({ spec: p.spec, x: p.x, y: p.y, w: p.w, h: p.h })),
  };
  if (dash.options.showDatetime !== undefined) {
    exp.showDatetime = dash.options.showDatetime;
  }
  if (dash.options.datetimeDefault !== undefined) {
    exp.datetimeDefault = dash.options.datetimeDefault;
  }
  return exp;
}

const dashboardExportSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  refreshSeconds: z.number().nullable(),
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  variables: z.array(z.record(z.string(), z.unknown())),
  panels: z.array(
    z.object({
      spec: z.record(z.string(), z.unknown()),
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
    }),
  ),
});

export function parseDashboardExport(json: string): DashboardExport {
  return dashboardExportSchema.parse(JSON.parse(json)) as unknown as DashboardExport;
}

export interface DashboardExportRead {
  parsed: DashboardExport | null;
  error: string | null;
}

export function readDashboardExport(json: string): DashboardExportRead {
  if (!json.trim()) return { parsed: null, error: null };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { parsed: null, error: "Not valid JSON." };
  }
  const result = dashboardExportSchema.safeParse(data);
  if (!result.success) return { parsed: null, error: z.prettifyError(result.error) };
  return { parsed: result.data as unknown as DashboardExport, error: null };
}
