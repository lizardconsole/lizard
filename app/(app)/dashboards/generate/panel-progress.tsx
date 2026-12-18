"use client";

import { Loader2, TriangleAlert, X } from "lucide-react";
import type { PanelDraftStatus } from "./draft-export";

export interface PanelProgressProps {
  status: PanelDraftStatus;
}

export function PanelProgress({ status }: PanelProgressProps) {
  if (status === "queued") {
    return (
      <span className="text-[11.5px] text-muted-foreground-faint">
        Queued
      </span>
    );
  }
  if (status === "generating") {
    return (
      <span className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
        <Loader2 className="size-3 animate-spin" /> Generating
      </span>
    );
  }
  if (status === "warning") return <TriangleAlert className="size-3.5 text-warning" />;
  if (status === "failed") return <X className="size-3.5 text-destructive" />;
  return null;
}
