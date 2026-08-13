"use client";

import { Pin } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { Dashboard } from "@/lib/types";
import { useDashboards } from "@/components/charts/use-dashboards";

export function DashboardPinButton({
  dashboardId,
  dashboardName,
  pinned,
  variant = "secondary",
  size = "sm",
}: {
  dashboardId: string;
  // Only needed where more than one pin button is ever on screen at once
  // (the library list) — a generic label is ambiguous to a screen reader
  // there, since every card's button would otherwise announce the same
  // thing. Single-dashboard contexts (the dashboard page itself) can omit
  // it; "Pin to sidebar" is already unambiguous with only one on the page.
  dashboardName?: string;
  pinned: boolean;
  variant?: "secondary" | "ghost";
  size?: "sm" | "icon-sm";
}) {
  const qc = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: async (next: boolean) => {
      const res = await fetch(`/api/dashboards/${dashboardId}/pin`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: next }),
      });
      if (!res.ok) throw new Error("Couldn't update pin");
    },
    onMutate: (next) => {
      qc.setQueriesData<Dashboard[]>({ queryKey: useDashboards.key }, (old) =>
        old?.map((d) => (d.id === dashboardId ? { ...d, pinned: next } : d)),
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
    <Button
      variant={variant}
      size={size}
      aria-label={label}
      title={label}
      disabled={isPending}
      onClick={() => mutate(!pinned)}
    >
      <Pin
        className={pinned ? "size-3.5 fill-current" : "size-3.5"}
        style={{ color: pinned ? "var(--primary)" : "var(--muted-foreground)" }}
      />
    </Button>
  );
}
