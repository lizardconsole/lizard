import { z } from "zod";
import type { Dashboard, DashboardVariable, PanelWithSpec } from "@/lib/types";
import type { TimeRange } from "@/lib/date-presets";
import { datetimeRangeSchema } from "@/lib/schemas/dashboard";

export interface DashboardExport {
  version: 1;
  name: string;
  refreshSeconds: number | null;
  showDatetime?: boolean;
  datetimeDefault?: TimeRange | null;
  variables: DashboardVariable[];
  panels: PanelWithSpec[];
}

export function toPanelExport(panel: PanelWithSpec): PanelWithSpec {
  return { spec: panel.spec, x: panel.x, y: panel.y, w: panel.w, h: panel.h };
}

export namespace toPanelExport {
  export function json(panel: PanelWithSpec): string {
    return JSON.stringify(toPanelExport(panel), null, 2);
  }
}

export function toDashboardExport(dash: Dashboard): DashboardExport {
  const exp: DashboardExport = {
    version: 1,
    name: dash.name,
    refreshSeconds: dash.refreshSeconds,
    variables: dash.variables,
    panels: dash.panels.map(toPanelExport),
  };
  if (dash.options.showDatetime !== undefined) {
    exp.showDatetime = dash.options.showDatetime;
  }
  if (dash.options.datetimeDefault !== undefined) {
    exp.datetimeDefault = dash.options.datetimeDefault;
  }
  return exp;
}

export namespace toDashboardExport {
  export function json(dash: Dashboard): string {
    return JSON.stringify(toDashboardExport(dash), null, 2);
  }
}

const panelExportSchema = z.object({
  spec: z.record(z.string(), z.unknown()),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});

const dashboardExportSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  refreshSeconds: z.number().nullable(),
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  variables: z.array(z.record(z.string(), z.unknown())),
  panels: z.array(panelExportSchema),
});

export function parseDashboardExport(json: string): DashboardExport {
  return dashboardExportSchema.parse(JSON.parse(json)) as unknown as DashboardExport;
}

export function parsePanelExport(json: string): PanelWithSpec | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const result = panelExportSchema.safeParse(data);
  return result.success ? (result.data as unknown as PanelWithSpec) : null;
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
