"use client";

import type { RefObject } from "react";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ClipboardCopy, Copy, Download, Expand, GripVertical, ImageDown, MoreVertical, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type { PanelView } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { formatNumber, type EchartsExportHandle } from "@/components/charts/chart-renderer";
import { StatIcon } from "@/components/charts/stat";
import { EMPTY_ARRAY } from "@/lib/empty";
import { cn } from "@/lib/utils";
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
import { resultToCsv, downloadBlob } from "@/lib/csv";
import { useConnectionNames } from "@/components/connections/hooks";
import { usePanelQuery, WaitingForVariablesError, type PanelQueryState } from "@/lib/dashboard/panel";

export const PANEL_LOOKAHEAD_MARGIN = "50% 0px";

export interface DashboardPanelProps {
  panel: Omit<PanelView, "dependsOn" | "revision">;
  locked: boolean;
  editable: boolean;
  onCopy?: (() => void) | undefined;
  onDelete(): void;
  onEdit(): void;
  onDuplicate(): void;
  onCrossFilter(field: string, value: string): void;
  onTimeRangeSelect?: ((from: string, to: string) => void) | undefined;
}

export interface BasePanelProps extends DashboardPanelProps, PanelQueryState {
  viewportRef: RefObject<HTMLDivElement | null>;
  waitingMessage?: string | null;
}

interface PanelStatusProps {
  waitingMessage: string | null;
  error: Error | null;
  isPending: boolean;
}

function PanelStatus({ waitingMessage, error, isPending }: PanelStatusProps) {
  const hint = error instanceof WaitingForVariablesError ? error.message : waitingMessage;
  if (hint) return <p className="text-[12.5px] px-1 text-muted-foreground">{hint}</p>;
  if (error) return <p className="text-[12.5px] px-1 text-destructive">{error.message}</p>;
  return isPending ? <Skeleton className="h-full w-full" /> : null;
}

export function BasePanel({
  panel,
  locked,
  editable,
  onDelete,
  onEdit,
  onDuplicate,
  onCrossFilter,
  onTimeRangeSelect,
  onCopy,
  viewportRef,
  waitingMessage = null,
  data,
  error,
  isPending,
}: BasePanelProps) {
  const qc = useQueryClient();
  const { spec, title } = panel;
  const connections = data?.connections ?? EMPTY_ARRAY;
  const nameById = useConnectionNames(connections);
  const chartRef = useRef<EchartsExportHandle | null>(null);
  const [expanded, setExpanded] = useState(false);

  const statView = spec.view.kind === "chart" && spec.view.chartType === "stat" ? spec.view : null;
  const canExportImage = spec.view.kind === "chart" && !statView;
  const frame = spec.view.kind === "gallery" ? "p-3" : "panel p-3";
  const refresh = () => usePanelQuery.invalidate(qc, panel.id);
  const exportCsv = () => {
    if (!data) return;
    downloadBlob(resultToCsv(data), "text/csv;charset=utf-8", `${title || "panel"}.csv`);
  };
  const exportPng = () => {
    if (!chartRef.current) return;
    const url = chartRef.current.getDataURL({ pixelRatio: 2 });
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title || "panel"}.png`;
    a.click();
  };

  return (
    <div ref={viewportRef} className={`${frame} flex flex-col min-w-0 h-full w-full overflow-hidden`}>
      <div className="@container flex items-center gap-1.5 mb-2">
        {editable && (
          <span
            className="drag-handle shrink-0 cursor-grab active:cursor-grabbing touch-none print:hidden text-muted-foreground-faint"
            aria-label="Drag to move panel"
          >
            <GripVertical className="size-3.5" />
          </span>
        )}
        {statView && data && <StatIcon view={statView} result={data} format={formatNumber} />}
        <span
          className={cn("truncate", statView ? "text-sm font-semibold" : "text-[13px] font-medium")}
          title={connections.map((id) => nameById.get(id) ?? id).join(", ")}
        >
          {title}
        </span>
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Panel options" className="print:hidden" />}>
            <MoreVertical className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {editable ? (
              <>
                {!locked && (
                  <>
                    <DropdownMenuItem onClick={onEdit}>
                      <Pencil className="size-3.5" /> Edit panel
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={onDuplicate}>
                      <Copy className="size-3.5" /> Duplicate
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuItem onClick={refresh}>
                  <RefreshCw className="size-3.5" /> Refresh data
                </DropdownMenuItem>
                {!locked && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={onDelete}>
                      <Trash2 className="size-3.5" /> Delete panel
                    </DropdownMenuItem>
                  </>
                )}
              </>
            ) : (
              <>
                <DropdownMenuItem onClick={() => setExpanded(true)}>
                  <Expand className="size-3.5" /> Expand
                </DropdownMenuItem>
                <DropdownMenuItem onClick={refresh}>
                  <RefreshCw className="size-3.5" /> Refresh data
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!data} onClick={exportCsv}>
                  <Download className="size-3.5" /> Export CSV
                </DropdownMenuItem>
                {canExportImage && (
                  <DropdownMenuItem disabled={!data} onClick={exportPng}>
                    <ImageDown className="size-3.5" /> Export image
                  </DropdownMenuItem>
                )}
                {!locked && onCopy && (
                  <DropdownMenuItem onClick={onCopy}>
                    <ClipboardCopy className="size-3.5" /> Copy panel
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className={cn("flex-1 min-h-0 min-w-0 overflow-hidden", statView && "-mx-3 -mb-3")}>
        <PanelStatus waitingMessage={waitingMessage} error={error} isPending={isPending} />
        {data && (
          <BlockRenderer
            spec={spec}
            connections={connections}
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

      <Dialog open={expanded} onOpenChange={setExpanded} title={title} resizable width="min(90vw, 72rem)" height="min(85vh, 46rem)">
        <div className="h-full min-w-0 overflow-hidden">
          {data && (
            <BlockRenderer
              spec={spec}
              connections={connections}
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
