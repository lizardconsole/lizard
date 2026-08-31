"use client";

import { useRouter } from "next/navigation";
import type { BlockSpec } from "@/lib/types";
import { request } from "@/lib/request";
import { DashboardSaveDialog } from "./dashboards/dashboard-save-dialog";

export interface SaveDashboardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultName?: string;
  // The panel this dashboard will contain — built by the caller from whatever it's
  // currently showing, so the dashboard opens looking the same.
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
      // Solo by default: this is one saved result, so it gets the whole page
      // rather than a quarter of a grid. Adding a second panel later promotes
      // it to a grid automatically.
      defaultLayout="solo"
      submitLabel="Save dashboard"
      onSubmit={async ({ name, tags, shared, teamIds, layout }) => {
        if (!spec) throw new Error("Nothing to save yet");
        const body = await request.post<{ id: string }>("/api/dashboards/from-query", {
          name,
          spec: { ...spec, title: name },
          shared,
          tags,
          teamIds,
          layout,
        });
        // Straight to the dashboard it just made — the point of saving is to land
        // on something readable, not to get a toast and stay where you were.
        router.push(`/dashboards/${body.id}`);
      }}
    />
  );
}
