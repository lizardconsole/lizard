import type { ChildrenProps } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SectionDividerProps {
  className?: string;
}

export function SectionDivider({ className }: SectionDividerProps) {
  return <div className={cn("border-t border-border", className)} />;
}

export function SectionLabel({ children }: ChildrenProps) {
  return (
    <div className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: "var(--muted-foreground-faint)" }}>
      {children}
    </div>
  );
}
