import type { ReactNode } from "react";

interface DetailRowProps {
  label: string;
  children: ReactNode;
}

export function DetailRow({ label, children }: DetailRowProps) {
  return (
    <div
      className="flex items-center justify-between gap-3 py-2 border-b last:border-b-0 text-[13px]"
      style={{ borderColor: "var(--border)" }}
    >
      <span style={{ color: "var(--muted-foreground)" }}>{label}</span>
      <span className="code text-right">{children}</span>
    </div>
  );
}
