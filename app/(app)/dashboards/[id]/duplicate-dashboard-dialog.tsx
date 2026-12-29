"use client";

import type { DashboardView, WithPermissionSet } from "@/lib/types";
import type { CreatedResponse } from "@/lib/types/route";
import { request } from "@/lib/request";
import { DashboardSaveDialog } from "../dashboard-save-dialog";

export interface DuplicateDashboardDialogProps {
  dash: WithPermissionSet<DashboardView>;
  open: boolean;
  onOpenChange(open: boolean): void;
}

export function DuplicateDashboardDialog({ dash, open, onOpenChange }: DuplicateDashboardDialogProps) {
  return (
    <DashboardSaveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Duplicate dashboard"
      description="Copies every panel and variable. The copy belongs to you."
      defaultName={`${dash.name} (copy)`}
      defaultTags={dash.tags}
      defaultShared={dash.shared}
      submitLabel="Duplicate"
      onSubmit={async ({ name, tags, shared, teams }) => {
        const body = await request.post<CreatedResponse>(`/api/dashboards/${dash.id}/duplicate`, { name, tags, shared, teams });
        window.location.href = `/dashboards/${body.id}?edit=true`;
      }}
    />
  );
}
