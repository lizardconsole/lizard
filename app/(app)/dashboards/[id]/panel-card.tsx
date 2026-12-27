"use client";

import type { DashboardVariable, Panel } from "@/lib/types";
import { config } from "@/config/client";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useInView } from "@/hooks/in-view";
import { missingVariables, selectFirstMessage, substituteVariables, usedVariables, variableValues } from "@/lib/dashboard-variables";
import { BasePanel, PANEL_LOOKAHEAD_MARGIN, usePanelQuery, type DashboardPanelProps } from "./base-panel";
import { loadQuery } from "./query-batch-loader";

export interface PanelCardProps extends DashboardPanelProps {
  panel: Panel;
  variables: DashboardVariable[];
}

export function PanelCard(props: PanelCardProps) {
  return (
    <ErrorBoundary>
      <PanelCardContent {...props} />
    </ErrorBoundary>
  );
}

function PanelCardContent({ variables, ...props }: PanelCardProps) {
  const { panel, refreshSeconds } = props;
  const { query, cacheSeconds } = panel.spec;
  const [viewportRef, inView] = useInView<HTMLDivElement>({ once: false, margin: PANEL_LOOKAHEAD_MARGIN });
  const used = usedVariables(query.sql, variables);
  const waitingFor = missingVariables(query.sql, used, query.dialect);
  const state = usePanelQuery({
    panel,
    enabled: inView && waitingFor.length === 0,
    visible: inView,
    refreshSeconds: inView ? refreshSeconds : null,
    queryKey: ["sql", query.sql, panel.connections, cacheSeconds, variableValues(used)],
    queryFn: async ({ signal }) => {
      const { connections } = panel;
      const result = await loadQuery(
        {
          target: query.target,
          connections,
          sql: substituteVariables(query.sql, used, query.dialect),
          dialect: query.dialect,
          cacheSeconds: cacheSeconds ?? config.DEFAULT_PANEL_CACHE_SECONDS,
        },
        { signal },
      );
      return { ...result, connections };
    },
  });
  const waitingMessage = waitingFor.length > 0 ? selectFirstMessage(waitingFor) : null;
  return <BasePanel {...props} {...state} viewportRef={viewportRef} waitingMessage={waitingMessage} />;
}
