"use client";

import type { FetchedPanel, VariableView } from "@/lib/types";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useInView } from "@/hooks/in-view";
import { variableValues } from "@/lib/dashboard-variables";
import { usePanelQuery } from "@/lib/dashboard/panel";
import { BasePanel, PANEL_LOOKAHEAD_MARGIN, type DashboardPanelProps } from "./base-panel";
import { loadSavedPanel } from "./query-batch-loader";

export interface SavedPanelProps extends DashboardPanelProps {
  panel: FetchedPanel;
  variables: VariableView[];
  dashboardId: string;
}

export function SavedPanel(props: SavedPanelProps) {
  return (
    <ErrorBoundary>
      <SavedPanelContent {...props} />
    </ErrorBoundary>
  );
}

function SavedPanelContent({ dashboardId, variables, ...props }: SavedPanelProps) {
  const { panel } = props;
  const [viewportRef, inView] = useInView<HTMLDivElement>({ once: false, margin: PANEL_LOOKAHEAD_MARGIN });
  const values = variableValues(variables.filter((v) => panel.dependsOn.has(v.name)));
  const state = usePanelQuery({
    panel,
    enabled: inView,
    queryKey: ["saved", dashboardId, panel.revision, panel.spec.view, values],
    queryFn: ({ signal }) => loadSavedPanel({ dashboardId, panelId: panel.id, variables }, { signal }),
  });
  return <BasePanel {...props} {...state} viewportRef={viewportRef} />;
}
