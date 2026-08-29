"use client";

// One panel: runs its query, renders the block, and carries the per-panel
// actions. Split out of the dashboard page so the solo layout can render it
// too without importing the page itself.
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  CopyPlus,
  Download,
  Expand,
  GripVertical,
  ImageDown,
  MoreVertical,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { DashboardSummary, DashboardVariable, Panel, QueryResult } from "@/lib/types";
import { DEFAULT_PANEL_CACHE_SECONDS, PANEL_REFRESH_MAX_JITTER_MS } from "@/config";
import { stableJitterMs } from "@/lib/jitter";
import { useInView } from "@/hooks/use-in-view";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { type EchartsExportHandle } from "@/components/charts/chart-renderer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog } from "@/components/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import { substituteVariables } from "@/lib/dashboard-variables";
import { resultToCsv, downloadBlob } from "@/lib/csv";

interface PanelCardProps {
  panel: Panel;
  refreshSeconds: number | null;
  // Current values of the dashboard's variables — substituted into spec.sql
  // (${name} tokens) before every fetch, and part of the query key.
  variables: DashboardVariable[];
  // Dashboard edit mode: the drag handle and the panel menu (edit / duplicate
  // / delete) only exist while editing — view mode is a clean read surface.
  editable: boolean;
  otherDashboards: DashboardSummary[];
  onDelete: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onCopyTo: (dashboardId: string, dashboardName: string) => void;
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect?: (from: string, to: string) => void;
}

export function PanelCard({
  panel,
  refreshSeconds,
  variables,
  editable,
  otherDashboards,
  onDelete,
  onEdit,
  onDuplicate,
  onCopyTo,
  onCrossFilter,
  onTimeRangeSelect,
}: PanelCardProps) {
  const qc = useQueryClient();
  const { spec } = panel;
  const chartRef = useRef<EchartsExportHandle | null>(null);
  const [expanded, setExpanded] = useState(false);
  const refreshJitterMs = useMemo(
    () =>
      refreshSeconds
        ? stableJitterMs(panel.id, Math.min(refreshSeconds * 200, PANEL_REFRESH_MAX_JITTER_MS))
        : 0,
    [panel.id, refreshSeconds],
  );
  const [viewportRef, inView] = useInView<HTMLDivElement>();
  const { data, error, isLoading } = useQuery<QueryResult>({
    enabled: inView,
    queryKey: ["panel", panel.id, spec.query.sql, spec.query.connections, spec.cacheSeconds, variables],
    queryFn: async ({ signal }) => {
      // A dashboard renders many panels at once — navigating away or a
      // variable/time-range change superseding this query shouldn't leave
      // an unindexed panel query running server-side for nothing.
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
    refetchInterval: refreshSeconds ? refreshSeconds * 1000 + refreshJitterMs : false,
  });

  // PNG export only makes sense for the ECharts-backed views — a table view
  // and a stat render as markup, not an echarts instance.
  const canExportImage = spec.view.kind === "chart" && spec.view.chartType !== "stat";
  const exportCsv = () => {
    if (!data) return;
    downloadBlob(resultToCsv(data), "text/csv;charset=utf-8", `${spec.title || "panel"}.csv`);
  };
  const exportPng = () => {
    if (!chartRef.current) return;
    const url = chartRef.current.getDataURL({ pixelRatio: 2 });
    const a = document.createElement("a");
    a.href = url;
    a.download = `${spec.title || "panel"}.png`;
    a.click();
  };

  return (
    <div ref={viewportRef} className="panel p-3 flex flex-col min-w-0 h-full w-full overflow-hidden">
      <div className="flex items-center gap-1.5 mb-2">
        {/* GridLayout's dragConfig.handle targets this class — whole-card drag
            would fight ECharts' pointer handling and the scrollable grid. */}
        {editable && (
          <span
            className="drag-handle shrink-0 cursor-grab active:cursor-grabbing"
            style={{ color: "var(--muted-foreground-faint)", touchAction: "none" }}
            aria-label="Drag to move panel"
          >
            <GripVertical className="size-3.5" />
          </span>
        )}
        <span className="text-[13px] font-medium truncate" title={spec.query.connections.join(", ")}>
          {spec.title}
        </span>
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Panel options" />}>
            <MoreVertical className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem disabled={!data} onClick={exportCsv}>
              <Download className="size-3.5" /> Export CSV
            </DropdownMenuItem>
            {canExportImage && (
              <DropdownMenuItem disabled={!data} onClick={exportPng}>
                <ImageDown className="size-3.5" /> Export image
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => setExpanded(true)}>
              <Expand className="size-3.5" /> Expand
            </DropdownMenuItem>
            {/* A client-side refetch of data you can already see — grouped
                with the other read actions, not gated behind edit mode,
                which left a viewer no way to refresh a stale panel. */}
            <DropdownMenuItem onClick={() => qc.invalidateQueries({ queryKey: ["panel", panel.id] })}>
              <RefreshCw className="size-3.5" /> Refresh data
            </DropdownMenuItem>
            {editable && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onEdit}>
                  <Pencil className="size-3.5" /> Edit panel
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onDuplicate}>
                  <Copy className="size-3.5" /> Duplicate
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <CopyPlus className="size-3.5" /> Copy to
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {otherDashboards.length === 0 && <DropdownMenuItem disabled>No other dashboards</DropdownMenuItem>}
                    {otherDashboards.map((d) => (
                      <DropdownMenuItem key={d.id} onClick={() => onCopyTo(d.id, d.name)}>
                        {d.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onDelete}>
                  <Trash2 className="size-3.5" /> Delete panel
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
        {(isLoading || !inView) && <Skeleton className="h-full w-full" />}
        {error && (
          <p className="text-[12.5px] px-1" style={{ color: "var(--destructive)" }}>
            {(error as Error).message}
          </p>
        )}
        {data && (
          <BlockRenderer
            spec={spec}
            result={data}
            height="100%"
            onCrossFilter={onCrossFilter}
            onTimeRangeSelect={onTimeRangeSelect}
            onReady={(inst) => {
              chartRef.current = inst;
            }}
          />
        )}
      </div>

      <Dialog
        open={expanded}
        onOpenChange={setExpanded}
        title={spec.title}
        resizable
        width="min(90vw, 72rem)"
        height="min(85vh, 46rem)"
      >
        {/* Same clamp the card body above uses, and for the same reason: a
            wide table has to scroll inside its own box. Without it the table
            widens the dialog's scroll area instead, and the close button —
            absolutely positioned against the popup — slides out of the corner
            as soon as anything is scrolled sideways. */}
        <div className="h-full min-w-0 overflow-hidden">
          {data && (
            <BlockRenderer
              spec={spec}
              result={data}
              height="100%"
              onCrossFilter={onCrossFilter}
              onTimeRangeSelect={onTimeRangeSelect}
            />
          )}
        </div>
      </Dialog>
    </div>
  );
}
