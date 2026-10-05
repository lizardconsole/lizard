"use client";

import { Pin } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { Dashboard } from "@/lib/types";
import { request } from "@/lib/request";
import { useDashboards, type DashboardsPage } from "@/components/charts/use-dashboards";

interface DashboardPinButtonProps {
  dashboardId: string;
  dashboardName?: string;
  pinned: boolean;
  variant?: "secondary" | "ghost";
  size?: "sm" | "icon-sm";
}

export function DashboardPinButton({ dashboardId, dashboardName, pinned, variant = "secondary", size = "sm" }: DashboardPinButtonProps) {
  const qc = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: async (next: boolean) => {
      await request.patch(`/api/dashboards/${dashboardId}/pin`, { pinned: next });
    },
    onMutate: (next) => {
      qc.setQueriesData<DashboardsPage>({ queryKey: useDashboards.key }, (old) =>
        old ? { ...old, rows: old.rows.map((d) => (d.id === dashboardId ? { ...d, pinned: next } : d)) } : old,
      );
      qc.setQueryData<Dashboard>(["dashboard", dashboardId], (old) => (old ? { ...old, pinned: next } : old));
    },
    onSettled: () => useDashboards.invalidate(qc),
  });

  const label = dashboardName
    ? pinned
      ? `Unpin "${dashboardName}" from sidebar`
      : `Pin "${dashboardName}" to sidebar`
    : pinned
      ? "Unpin from sidebar"
      : "Pin to sidebar";

  return (
    <Button variant={variant} size={size} aria-label={label} title={label} disabled={isPending} onClick={() => mutate(!pinned)}>
      <Pin
        className={pinned ? "size-3.5 fill-current" : "size-3.5"}
        style={{ color: pinned ? "var(--primary)" : "var(--muted-foreground)" }}
      />
    </Button>
  );
}
