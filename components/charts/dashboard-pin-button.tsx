"use client";

import { Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDashboardPin } from "@/components/charts/hooks";

interface DashboardPinButtonProps {
  dashboardId: string;
  pinned: boolean;
  variant?: "secondary" | "ghost";
  size?: "sm" | "icon-sm";
}

export function DashboardPinButton({ dashboardId, pinned, variant = "secondary", size = "sm" }: DashboardPinButtonProps) {
  const { mutate, isPending } = useDashboardPin(dashboardId);
  const label = pinned ? "Unpin from sidebar" : "Pin to sidebar";

  return (
    <Button variant={variant} size={size} aria-label={label} title={label} disabled={isPending} onClick={() => mutate(!pinned)}>
      <Pin
        className={pinned ? "size-3.5 fill-current" : "size-3.5"}
        style={{ color: pinned ? "var(--primary)" : "var(--muted-foreground)" }}
      />
    </Button>
  );
}
