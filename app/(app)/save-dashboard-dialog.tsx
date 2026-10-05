"use client";

import type { CreatedResponse } from "@/lib/types/route";
import { useRouter } from "next/navigation";
import type { BlockSpec } from "@/lib/types";
import { request } from "@/lib/request";
import { DashboardSaveDialog } from "./dashboards/dashboard-save-dialog";

export interface SaveDashboardDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  defaultName?: string;
  spec: BlockSpec | null;
}

export function SaveDashboardDialog({ open, onOpenChange, defaultName = "", spec }: SaveDashboardDialogProps) {
  const router = useRouter();

  return (
    <DashboardSaveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Save as dashboard"
      defaultName={defaultName}
      defaultLayout="solo"
      submitLabel="Save dashboard"
      onSubmit={async ({ name, tags, shared, teamIds, layout }) => {
        if (!spec) throw new Error("Nothing to save yet");
        const body = await request.post<CreatedResponse>("/api/dashboards/from-query", {
          name,
          spec: { ...spec, title: name },
          shared,
          tags,
          teamIds,
          layout,
        });
        router.push(`/dashboards/${body.id}`);
      }}
    />
  );
}
