import type { CreatedResponse } from "@/lib/types/route";
import type { DashboardExport } from "@/lib/dashboard-export";
import { request } from "@/lib/request";

export interface CreateFromExportOverrides {
  name?: string;
  tags?: string[];
  shared?: boolean;
  teamIds?: string[];
  layout: "solo" | "grid" | undefined;
  showDatetime?: boolean;
}

export async function createDashboardFromExport(parsed: DashboardExport, overrides?: CreateFromExportOverrides): Promise<string> {
  const dash = await request.post<CreatedResponse>("/api/dashboards/import", {
    name: overrides?.name ?? parsed.name,
    refreshSeconds: parsed.refreshSeconds,
    tags: overrides?.tags,
    shared: overrides?.shared,
    teamIds: overrides?.teamIds,
    layout: overrides?.layout ?? "grid",
    showDatetime: overrides?.showDatetime ?? parsed.showDatetime,
    datetimeDefault: parsed.datetimeDefault,
    variables: parsed.variables,
    rows: parsed.rows,
    panels: parsed.panels,
  });
  return dash.id;
}
