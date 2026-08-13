"use client";

// Shared Grafana-style auto-refresh picker — every "how often should this
// view re-fetch itself" dropdown (table browsing, dashboards, …) renders
// through this instead of repeating the option list and select boilerplate.
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { DataSelect } from "@/components/ui/data-select";

export const AUTO_REFRESH_OPTIONS = [
  { value: 0, label: "off" },
  { value: 5000, label: "5s" },
  { value: 10000, label: "10s" },
  { value: 30000, label: "30s" },
  { value: 60000, label: "1m" },
  { value: 300000, label: "5m" },
] as const;

export function AutoRefreshSelect({
  value,
  onChange,
  size = "sm",
  className,
  // Off when this sits directly beside a manual refresh button that already
  // carries its own RefreshCw — showing the icon twice in the same cluster
  // reads as a mistake, not emphasis (see the browse table toolbar).
  showIcon = true,
}: {
  value: number; // ms, 0 = off
  onChange: (ms: number) => void;
  size?: "sm" | "default";
  className?: string;
  showIcon?: boolean;
}) {
  const options = AUTO_REFRESH_OPTIONS as unknown as { value: number; label: string }[];
  const selected = options.find((o) => o.value === value) ?? options[0];
  return (
    <DataSelect
      items={options}
      value={selected}
      onChange={(o) => o && onChange(o.value)}
      getLabel={(o) =>
        showIcon ? (
          <span className="flex items-center gap-1.5">
            <RefreshCw
              className="size-3.5"
              style={{ color: o.value ? "var(--primary)" : "var(--muted-foreground-faint)" }}
            />
            {o.label}
          </span>
        ) : (
          o.label
        )
      }
      size={size}
      // Styled to match a secondary Button, because that's what it sits
      // beside — the dashboard toolbar puts it between the date-range trigger
      // and the pin/settings/edit group, all of which are secondary Buttons.
      // SelectTrigger defaults to `border-input`, a lighter token than the
      // Button's `border-border`, so at rest it read as a different kind of
      // control in an otherwise uniform row. The dark-mode pair matches for
      // the same reason.
      className={cn("border-border bg-card dark:border-transparent dark:bg-secondary", className)}
    />
  );
}
