"use client";

import type { ValueOption } from "@/lib/types/options";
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

interface AutoRefreshSelectProps {
  value: number;
  onChange(ms: number): void;
  size?: "sm" | "default";
  className?: string;
  showIcon?: boolean;
}

export function AutoRefreshSelect({ value, onChange, size = "sm", className, showIcon = true }: AutoRefreshSelectProps) {
  const options = AUTO_REFRESH_OPTIONS as unknown as ValueOption<number>[];
  const selected = options.find((o) => o.value === value) ?? options[0]!;
  return (
    <DataSelect
      items={options}
      value={selected}
      onChange={(o) => o && onChange(o.value)}
      getLabel={(o) =>
        showIcon ? (
          <span className="flex items-center gap-1.5">
            <RefreshCw className="size-3.5" style={{ color: o.value ? "var(--primary)" : "var(--muted-foreground-faint)" }} />
            {o.label}
          </span>
        ) : (
          o.label
        )
      }
      size={size}
      className={cn(
        "border-border bg-card py-0 text-[0.8rem] hover:bg-muted dark:border-transparent dark:bg-secondary dark:hover:bg-secondary/70",
        className,
      )}
    />
  );
}
