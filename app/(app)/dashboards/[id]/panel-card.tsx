"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCopy, Copy, Download, Expand, GripVertical, ImageDown, MoreVertical, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { DashboardVariable, Panel, QueryResult } from "@/lib/types";
import { config } from "@/config/client";
import { stableJitterMs } from "@/lib/jitter";
import { useInView } from "@/hooks/in-view";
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
} from "@/components/ui/dropdown-menu";
import { substituteVariables } from "@/lib/dashboard-variables";
import { resultToCsv, downloadBlob } from "@/lib/csv";
import { copyText } from "@/lib/clipboard";
import { toPanelExport } from "@/lib/dashboard-export";
import { loadQuery } from "./query-batch-loader";

interface PanelCardProps {
  panel: Panel;
  refreshSeconds: number | null;
  variables: DashboardVariable[];
  editable: boolean;
  prefetch: boolean;
  onDelete(): void;
  onEdit(): void;
  onDuplicate(): void;
  onCrossFilter(field: string, value: string): void;
  onTimeRangeSelect?: ((from: string, to: string) => void) | undefined;
}

export function PanelCard({
  panel,
  refreshSeconds,
  variables,
  editable,
  prefetch,
  onDelete,
  onEdit,
  onDuplicate,
  onCrossFilter,
  onTimeRangeSelect,
}: PanelCardProps) {
  const DEFAULT_PANEL_CACHE_SECONDS = config.DEFAULT_PANEL_CACHE_SECONDS;
  const PANEL_REFRESH_MAX_JITTER_MS = config.PANEL_REFRESH_MAX_JITTER_MS;
  const qc = useQueryClient();
  const { spec } = panel;
  const chartRef = useRef<EchartsExportHandle | null>(null);
  const [expanded, setExpanded] = useState(false);
  const refreshJitterMs = useMemo(
    () => (refreshSeconds ? stableJitterMs(panel.id, Math.min(refreshSeconds * 200, PANEL_REFRESH_MAX_JITTER_MS)) : 0),
    [panel.id, refreshSeconds],
  );
  const [viewportRef, inView] = useInView<HTMLDivElement>();
  const { data, error, isLoading } = useQuery<QueryResult>({
    enabled: inView || prefetch,
    queryKey: ["panel", panel.id, spec.query.sql, spec.query.connections, spec.cacheSeconds, variables],
    queryFn: ({ signal }) =>
      loadQuery(
        {
          target: spec.query.target,
          connections: spec.query.connections,
          sql: substituteVariables(spec.query.sql, variables, spec.query.dialect),
          dialect: spec.query.dialect,
          cacheSeconds: spec.cacheSeconds ?? DEFAULT_PANEL_CACHE_SECONDS,
        },
        { signal },
      ),
    staleTime: 30_000,
    refetchInterval: refreshSeconds && inView ? refreshSeconds * 1000 + refreshJitterMs : false,
  });

  const canExportImage = spec.view.kind === "chart" && spec.view.chartType !== "stat";
  const exportCsv = () => {
    if (!data) return;
    downloadBlob(resultToCsv(data), "text/csv;charset=utf-8", `${spec.title || "panel"}.csv`);
  };
  const copyPanel = async () => {
    const copied = await copyText(toPanelExport.json(panel));
    toast(copied ? `Copied "${spec.title}" — paste it into any dashboard` : "Couldn't copy the panel");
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
        {editable && (
          <span
            className="drag-handle shrink-0 cursor-grab active:cursor-grabbing print:hidden"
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
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Panel options" className="print:hidden" />}>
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
            <DropdownMenuItem onClick={() => qc.invalidateQueries({ queryKey: ["panel", panel.id] })}>
              <RefreshCw className="size-3.5" /> Refresh data
            </DropdownMenuItem>
            <DropdownMenuItem onClick={copyPanel}>
              <ClipboardCopy className="size-3.5" /> Copy panel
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
        {(isLoading || (!inView && !data)) && <Skeleton className="h-full w-full" />}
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

      <Dialog open={expanded} onOpenChange={setExpanded} title={spec.title} resizable width="min(90vw, 72rem)" height="min(85vh, 46rem)">
        <div className="h-full min-w-0 overflow-hidden">
          {data && (
            <BlockRenderer spec={spec} result={data} height="100%" onCrossFilter={onCrossFilter} onTimeRangeSelect={onTimeRangeSelect} />
          )}
        </div>
      </Dialog>
    </div>
  );
}
