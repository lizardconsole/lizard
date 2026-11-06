"use client";

import { Pagination } from "@/components/pagination";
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

export interface ListFooterProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPage(page: number): void;
}

export function ListFooter({ page, pageSize, total, totalPages, onPage }: ListFooterProps) {
  if (totalPages <= 1) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
      <span>
        Showing {((page - 1) * pageSize + 1).toLocaleString()}–{Math.min(page * pageSize, total).toLocaleString()} of{" "}
        {total.toLocaleString()}
      </span>
      <Pagination page={page} total={totalPages} onChange={onPage} />
    </div>
  );
}
