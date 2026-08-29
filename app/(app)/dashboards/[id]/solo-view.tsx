"use client";

import Link from "next/link";
import { Settings2, Edit, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { Dashboard, DashboardVariable, Panel, QueryResult } from "@/lib/types";
import { DEFAULT_PANEL_CACHE_SECONDS } from "@/config";
import { useAuth } from "@/components/auth-context";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { DashboardPinButton } from "@/components/charts/dashboard-pin-button";
import { Skeleton } from "@/components/ui/skeleton";
import { substituteVariables, referencesVariable, DATETIME_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { ErrorBoundary } from "@/components/ui/error-boundary";

interface SoloDashboardViewProps {
  dash: Dashboard;
  // Null right after a solo dashboard is created — solo pages hold at most
  // one panel, and this one hasn't been added yet.
  panel: Panel | null;
  variables: DashboardVariable[];
  datetime: DashboardVariable;
  updateVar: (name: string, patch: Partial<DashboardVariable>) => void;
  updateDatetime: (patch: Partial<DashboardVariable>) => void;
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect: (from: string, to: string) => void;
  onEditPanel: () => void;
  onAddPanel: () => void;
  onPatch: (fields: { refreshSeconds?: number | null }) => void;
}

function SoloPanelRenderer({
  panel,
  refreshSeconds,
  variables,
  onCrossFilter,
  onTimeRangeSelect,
}: {
  panel: Panel;
  refreshSeconds: number | null;
  variables: DashboardVariable[];
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect?: (from: string, to: string) => void;
}) {
  const { spec } = panel;
  const { data, error, isLoading } = useQuery<QueryResult>({
    queryKey: ["panel", panel.id, spec.query.sql, spec.query.connections, spec.cacheSeconds, variables],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: spec.query.target,
          connections: spec.query.connections,
          sql: substituteVariables(spec.query.sql, variables),
          dialect: spec.query.dialect,
          cacheSeconds: spec.cacheSeconds ?? DEFAULT_PANEL_CACHE_SECONDS,
        }),
        signal,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "query failed");
      return body;
    },
    staleTime: 30_000,
    refetchInterval: refreshSeconds ? refreshSeconds * 1000 : false,
  });

  if (isLoading) return <Skeleton className="h-full w-full" />;
  if (error) {
    return (
      <p className="text-[12.5px]" style={{ color: "var(--destructive)" }}>
        {(error as Error).message}
      </p>
    );
  }
  if (!data) return null;

  const content = (
    <BlockRenderer
      spec={spec}
      result={data}
      height="100%"
      onCrossFilter={onCrossFilter}
      onTimeRangeSelect={onTimeRangeSelect}
    />
  );

  if (spec.view.kind === "chart" || spec.view.kind === "record") {
    return <div className="panel p-4 flex flex-col h-full w-full overflow-hidden">{content}</div>;
  }

  return content;
}

export function SoloDashboardView({
  dash,
  panel,
  variables,
  datetime,
  updateVar,
  updateDatetime,
  onCrossFilter,
  onTimeRangeSelect,
  onEditPanel,
  onAddPanel,
  onPatch,
}: SoloDashboardViewProps) {
  const { isEditor } = useAuth();
  const usesDatetimeToken = (dash.panels ?? []).some((p) =>
    referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME),
  );
  const hasDatetime = dash.options.showDatetime || usesDatetimeToken;

  return (
    <div className="h-[calc(100dvh-2rem)] flex flex-col min-h-0 overflow-hidden">
      <Breadcrumbs
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: dash.name }]}
      />
      <div className="flex items-center gap-1 mb-1 shrink-0">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        <DashboardPinButton dashboardId={dash.id} pinned={!!dash.pinned} variant="ghost" size="icon-sm" />
        <span className="flex-1" />
        {(dash.options.showDatetime || usesDatetimeToken) && (
          <VariableValueControl variable={datetime} onChange={updateDatetime} />
        )}
        {isEditor && (
          <AutoRefreshSelect
            value={(dash.refreshSeconds ?? 0) * 1000}
            onChange={(ms) => onPatch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
          />
        )}
        <ButtonGroup>
          {isEditor && (
            <Button
              size="sm"
              variant="secondary"
              aria-label="Dashboard settings"
              title="Dashboard settings"
              nativeButton={false}
              render={<Link href={`/dashboards/${dash.id}/settings`} />}
            >
              <Settings2 className="size-3.5" />
            </Button>
          )}
          {isEditor &&
            (panel ? (
              <Button size="sm" variant="secondary" onClick={onEditPanel} title="Edit panel">
                <Edit className="size-3.5" />
              </Button>
            ) : (
              <Button size="sm" onClick={onAddPanel} title="Add panel">
                <Plus className="size-3.5" /> Add panel
              </Button>
            ))}
        </ButtonGroup>
      </div>

      {variables.length > 0 && (
        <div className="flex items-center gap-3 mb-5 flex-wrap shrink-0">
          {variables.map((v) => (
            <div key={v.name} className="flex items-center gap-1.5">
              <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {v.label || v.name}
              </span>
              <VariableValueControl variable={v} onChange={(patch) => updateVar(v.name, patch)} />
            </div>
          ))}
        </div>
      )}

      <div className="flex-1 min-h-0">
        {panel ? (
          <ErrorBoundary>
            <SoloPanelRenderer
              panel={panel}
              refreshSeconds={dash.refreshSeconds}
              variables={[...variables, datetime]}
              onCrossFilter={onCrossFilter}
              onTimeRangeSelect={hasDatetime ? onTimeRangeSelect : undefined}
            />
          </ErrorBoundary>
        ) : (
          <div
            className="h-full flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed"
            style={{ borderColor: "var(--border)" }}
          >
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              This dashboard doesn&apos;t have a panel yet.
            </p>
            {isEditor && (
              <Button onClick={onAddPanel}>
                <Plus className="size-3.5" /> Add panel
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
