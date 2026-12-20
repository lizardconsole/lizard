import type { DashboardOutline, DashboardPanelBrief, PanelDraft } from "@/lib/types";
import type { DashboardExport } from "@/lib/dashboard-export";
import { packPanels } from "@/lib/dashboard-layout";
import { pruneUnusedVariables } from "@/lib/dashboard-variables";
import { toTimeRange } from "@/lib/date-presets";

export type PanelDraftStatus = "queued" | "generating" | "ok" | "warning" | "failed";

export interface GenerationDraft {
  brief: DashboardPanelBrief;
  status: PanelDraftStatus;
  panel: PanelDraft | null;
  message: string | undefined;
  activity: string | undefined;
}

export interface ReadyPanel {
  brief: DashboardPanelBrief;
  panel: PanelDraft;
}

export function queuedDraft(brief: DashboardPanelBrief): GenerationDraft {
  return { brief, status: "queued", panel: null, message: undefined, activity: undefined };
}

export function readyPanels(drafts: GenerationDraft[]): ReadyPanel[] {
  return drafts.flatMap(({ brief, panel }) => (panel ? [{ brief, panel }] : []));
}

export function dashboardExport(outline: DashboardOutline, drafts: GenerationDraft[]): DashboardExport {
  const ready = readyPanels(drafts);
  const positions = packPanels(ready.map(({ brief }) => ({ w: brief.w, h: brief.h })));
  const panels = ready.flatMap(({ panel }, i) => {
    const position = positions[i];
    return position ? [{ ...panel, ...position }] : [];
  });
  return {
    version: 1,
    name: outline.name,
    refreshSeconds: null,
    showDatetime: outline.wantsDateRange,
    datetimeDefault: outline.datetimeDefault ? toTimeRange(outline.datetimeDefault) : null,
    variables: pruneUnusedVariables(
      outline.variables,
      panels.map((p) => p.spec.query.sql),
    ),
    panels,
  };
}
