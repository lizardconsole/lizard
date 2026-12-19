"use client";

import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useInView } from "@/hooks/in-view";
import { BasePanel, panelVariables, usePanelQuery, type DashboardPanelProps } from "./base-panel";
import { loadSavedPanel } from "./query-batch-loader";

export interface SavedPanelProps extends DashboardPanelProps {
  dashboardId: string;
}

export function SavedPanel(props: SavedPanelProps) {
  return (
    <ErrorBoundary>
      <SavedPanelContent {...props} />
    </ErrorBoundary>
  );
}

function SavedPanelContent({ dashboardId, ...props }: SavedPanelProps) {
  const { panel, variables, refreshSeconds, prefetch } = props;
  const [viewportRef, inView] = useInView<HTMLDivElement>();
  const { values, waitingFor } = panelVariables(panel, variables);
  const state = usePanelQuery({
    panel,
    enabled: (inView || prefetch) && waitingFor.length === 0,
    refreshSeconds: inView ? refreshSeconds : null,
    queryKey: ["saved", dashboardId, panel.spec.query, panel.spec.cacheSeconds, values],
    queryFn: ({ signal }) => loadSavedPanel({ dashboardId, panelId: panel.id, variables }, { signal }),
  });
  return <BasePanel {...props} {...state} viewportRef={viewportRef} waitingFor={waitingFor} />;
}
