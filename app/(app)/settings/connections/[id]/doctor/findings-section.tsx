"use client";

import { Button } from "@/components/ui/button";

export interface FindingsSectionProps {
  title: string;
  count: number;
  selected: number;
  onToggleAll(checked: boolean): void;
  apply: React.ReactNode;
  children: React.ReactNode;
  emptyMessage: string | undefined;
}

export function FindingsSection({ title, count, selected, onToggleAll, apply, children, emptyMessage }: FindingsSectionProps) {
  if (count === 0) {
    if (!emptyMessage) return null;
    return (
      <section className="border-t pt-6 pb-4 text-center" style={{ borderColor: "var(--border)" }}>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {emptyMessage}
        </p>
      </section>
    );
  }
  return (
    <section className="border-t pt-3" style={{ borderColor: "var(--border)" }}>
      <div className="flex items-center justify-between gap-3 px-1 pb-1 flex-wrap">
        <h3 className="text-[13.5px] font-semibold">
          {title}{" "}
          <span className="font-normal" style={{ color: "var(--muted-foreground-faint)" }}>
            {selected} of {count} selected
          </span>
        </h3>
        <div className="flex gap-1 items-center">
          <Button variant="ghost" size="sm" onClick={() => onToggleAll(true)}>
            All
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onToggleAll(false)}>
            None
          </Button>
          {apply}
        </div>
      </div>
      <div className="max-h-105 overflow-y-auto scrollbar-thin">{children}</div>
    </section>
  );
}
