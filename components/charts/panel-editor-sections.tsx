import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SectionDivider({ className }: { className?: string }) {
  return <div className={cn("border-t border-border", className)} />;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div
      className="text-[11px] font-semibold tracking-wide uppercase"
      style={{ color: "var(--muted-foreground-faint)" }}
    >
      {children}
    </div>
  );
}
