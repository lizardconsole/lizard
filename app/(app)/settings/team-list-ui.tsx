"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface FilterChipProps {
  label: string;
  count: number;
  color?: string;
  active: boolean;
  onClick(): void;
}

export function FilterChip({ label, count, color, active, onClick }: FilterChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] transition-colors",
        active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted",
      )}
    >
      {color && <span className="size-1.5 shrink-0 rounded-full" style={{ background: color }} />}
      {label}
      <span className={cn("tabular-nums", active ? "opacity-70" : "opacity-60")}>{count.toLocaleString()}</span>
    </button>
  );
}

export interface EmptyStateProps {
  children: React.ReactNode;
}

export function EmptyState({ children }: EmptyStateProps) {
  return (
    <p className="rounded-lg border border-dashed px-3 py-8 text-center text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
      {children}
    </p>
  );
}

export interface ShowMoreProps {
  shown: number;
  total: number;
  pageSize: number;
  onMore(): void;
}

export function ShowMore({ shown, total, pageSize, onMore }: ShowMoreProps) {
  if (total <= shown) return null;
  return (
    <div className="mt-2 flex items-center justify-between gap-2 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
      <span>
        Showing {shown.toLocaleString()} of {total.toLocaleString()}
      </span>
      <Button variant="ghost" size="sm" onClick={onMore}>
        Show {Math.min(pageSize, total - shown)} more
      </Button>
    </div>
  );
}
