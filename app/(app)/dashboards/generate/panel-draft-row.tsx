"use client";

import { LayoutGrid, RotateCw, TriangleAlert } from "lucide-react";
import { blockViewLabel } from "@/lib/types";
import { Button } from "@/components/ui/button";
import type { PanelDraft } from "./draft-export";
import { PanelProgress } from "./panel-progress";

export interface PanelDraftRowProps {
  draft: PanelDraft;
  onRetry(id: string): void;
}

export function PanelDraftRow({ draft, onRetry }: PanelDraftRowProps) {
  const { brief, status, spec, message, activity } = draft;
  const failed = status === "failed";
  return (
    <div className="panel px-2.5 py-1.5">
      <div className="flex items-center gap-2 text-[12.5px]">
        <LayoutGrid className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
        <span className="flex-1 min-w-0 truncate">{spec?.title ?? brief.title}</span>
        <PanelProgress status={status} />
        <span style={{ color: "var(--muted-foreground)" }}>{spec ? blockViewLabel(spec.view) : brief.chartType}</span>
        <span className="tag" style={{ fontSize: 10 }}>
          {brief.w}×{brief.h}
        </span>
        {failed && (
          <Button variant="ghost" size="sm" className="h-6 px-1.5" onClick={() => onRetry(brief.id)}>
            <RotateCw className="size-3" /> Retry
          </Button>
        )}
      </div>
      {status === "generating" && activity && (
        <div className="text-[11.5px] mt-1 truncate" style={{ color: "var(--muted-foreground-faint)" }}>
          {activity}
        </div>
      )}
      {message && (
        <div
          className="flex items-start gap-1.5 text-[11.5px] mt-1"
          style={{ color: failed ? "var(--destructive)" : "var(--warning)" }}
        >
          <TriangleAlert className="size-3.5 shrink-0 mt-px" />
          <span className="min-w-0">{message}</span>
        </div>
      )}
    </div>
  );
}
