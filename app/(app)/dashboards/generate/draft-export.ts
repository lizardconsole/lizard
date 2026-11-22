import type { BlockSpec, DashboardOutline, DashboardPanelBrief } from "@/lib/types";
import type { DashboardExport } from "@/lib/dashboard-export";
import { packPanels } from "@/lib/dashboard-layout";
import { pruneUnusedVariables } from "@/lib/dashboard-variables";
import { toTimeRange } from "@/lib/date-presets";

export type PanelDraftStatus = "queued" | "generating" | "ok" | "warning" | "failed";

export interface PanelDraft {
  brief: DashboardPanelBrief;
  status: PanelDraftStatus;
  spec: BlockSpec | null;
  message: string | undefined;
  activity: string | undefined;
}

export interface ReadyPanel {
  brief: DashboardPanelBrief;
  spec: BlockSpec;
}

export function queuedDraft(brief: DashboardPanelBrief): PanelDraft {
  return { brief, status: "queued", spec: null, message: undefined, activity: undefined };
}

export function readyPanels(drafts: PanelDraft[]): ReadyPanel[] {
  return drafts.flatMap(({ brief, spec }) => (spec ? [{ brief, spec }] : []));
}

export function dashboardExport(outline: DashboardOutline, drafts: PanelDraft[]): DashboardExport {
  const ready = readyPanels(drafts);
  const positions = packPanels(ready.map(({ brief }) => ({ w: brief.w, h: brief.h })));
  const panels = ready.flatMap(({ spec }, i) => {
    const position = positions[i];
    return position ? [{ spec, ...position }] : [];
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
