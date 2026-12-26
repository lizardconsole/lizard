"use client";

import { config } from "@/config/client";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useInView } from "@/hooks/in-view";
import { substituteVariables } from "@/lib/dashboard-variables";
import { BasePanel, panelVariables, usePanelQuery, type DashboardPanelProps } from "./base-panel";
import { loadQuery } from "./query-batch-loader";

export function PanelCard(props: DashboardPanelProps) {
  return (
    <ErrorBoundary>
      <PanelCardContent {...props} />
    </ErrorBoundary>
  );
}

function PanelCardContent(props: DashboardPanelProps) {
  const { panel, variables, refreshSeconds, prefetch } = props;
  const { query, cacheSeconds } = panel.spec;
  const [viewportRef, inView] = useInView<HTMLDivElement>();
  const { used, values, waitingFor } = panelVariables(panel, variables);
  const state = usePanelQuery({
    panel,
    enabled: (inView || prefetch) && waitingFor.length === 0,
    refreshSeconds: inView ? refreshSeconds : null,
    queryKey: ["sql", query.sql, panel.connections, cacheSeconds, values],
    queryFn: ({ signal }) =>
      loadQuery(
        {
          target: query.target,
          connections: panel.connections,
          sql: substituteVariables(query.sql, used, query.dialect),
          dialect: query.dialect,
          cacheSeconds: cacheSeconds ?? config.DEFAULT_PANEL_CACHE_SECONDS,
        },
        { signal },
      ),
  });
  return <BasePanel {...props} {...state} viewportRef={viewportRef} waitingFor={waitingFor} />;
}
