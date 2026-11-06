import type { ReactNode } from "react";

interface DetailRowProps {
  label: string;
  children: ReactNode;
}

export function DetailRow({ label, children }: DetailRowProps) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-[13px]">
      <dt className="shrink-0" style={{ color: "var(--muted-foreground)" }}>
        {label}
      </dt>
      <dd className="code min-w-0 truncate text-right" title={typeof children === "string" ? children : undefined}>
        {children}
      </dd>
    </div>
  );
}
