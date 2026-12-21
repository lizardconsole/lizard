import { z } from "zod";
import type { Dashboard, DashboardRow, DashboardVariable, PanelWithSpec } from "@/lib/types";
import type { TimeRange } from "@/lib/date-presets";
import { dashboardVariablesSchema, datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { v7 } from "@/lib/uuid";
import { variableConnections, withVariableConnections } from "@/lib/dashboard-variables";

export interface RowExport {
  title: string;
  y: number;
  collapsed: boolean;
}

export interface PanelExport extends PanelWithSpec {
  row?: number | undefined;
}

export interface DashboardExport {
  version: 1;
  name: string;
  refreshSeconds: number | null;
  showDatetime?: boolean;
  datetimeDefault?: TimeRange | null;
  variables: DashboardVariable[];
  rows?: RowExport[];
  panels: PanelExport[];
}

export function toPanelExport(panel: PanelWithSpec): PanelWithSpec {
  return {
    title: panel.title,
    connections: panel.connections,
    spec: panel.spec,
    x: panel.x,
    y: panel.y,
    w: panel.w,
    h: panel.h,
  };
}

export namespace toPanelExport {
  export function json(panel: PanelWithSpec): string {
    return JSON.stringify(toPanelExport(panel), null, 2);
  }
}

export function toDashboardExport(dash: Dashboard, nameById: ReadonlyMap<string, string>): DashboardExport {
  const rows = dash.options.rows ?? [];
  const rowOfPanel = new Map<string, number>();
  rows.forEach((row, index) => row.panelIds.forEach((panelId) => rowOfPanel.set(panelId, index)));
  const exp: DashboardExport = {
    version: 1,
    name: dash.name,
    refreshSeconds: dash.refreshSeconds,
    variables: dash.variables.map((v) =>
      withVariableConnections(
        v,
        variableConnections(v).map((key) => nameById.get(key) ?? key),
      ),
    ),
    panels: dash.panels.map((panel) => {
      const exported: PanelExport = { ...toPanelExport(panel), connections: panel.connections.map((id) => nameById.get(id) ?? id) };
      const row = rowOfPanel.get(panel.id);
      if (row !== undefined) exported.row = row;
      return exported;
    }),
  };
  if (rows.length > 0) {
    exp.rows = rows.map(({ title, y, collapsed }) => ({ title, y, collapsed }));
  }
  if (dash.options.showDatetime !== undefined) {
    exp.showDatetime = dash.options.showDatetime;
  }
  if (dash.options.datetimeDefault !== undefined) {
    exp.datetimeDefault = dash.options.datetimeDefault;
  }
  return exp;
}

export namespace toDashboardExport {
  export function json(dash: Dashboard, nameById: ReadonlyMap<string, string>): string {
    return JSON.stringify(toDashboardExport(dash, nameById), null, 2);
  }
}

export const rowExportSchema = z.object({
  title: z.string(),
  y: z.number(),
  collapsed: z.boolean(),
});

const panelExportSchema = z.object({
  title: z.string(),
  connections: z.array(z.string()).min(1),
  spec: blockSpecSchema,
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  row: z.number().int().min(0).optional(),
});

export const dashboardExportSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  refreshSeconds: z.number().nullable(),
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  variables: dashboardVariablesSchema,
  rows: z.array(rowExportSchema).optional(),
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

export interface RowsExportSource {
  rows?: RowExport[] | undefined;
  panels: Pick<PanelExport, "row">[];
}

export function rowsFromExport({ rows = [], panels }: RowsExportSource, panelIds: (string | null)[]): DashboardRow[] {
  return rows.map((row, index) => ({
    id: v7(),
    title: row.title,
    y: row.y,
    collapsed: row.collapsed,
    panelIds: panels.flatMap((panel, i) => {
      const panelId = panelIds[i];
      return panel.row === index && panelId ? [panelId] : [];
    }),
  }));
}
