"use client";

import { TriangleAlert } from "lucide-react";

export interface ScanNoticesProps {
  error: string | null;
  warnings: string[];
}

export function ScanNotices({ error, warnings }: ScanNoticesProps) {
  return (
    <>
      {error && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      {warnings.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <p className="text-[13px] flex items-center gap-1.5">
            <TriangleAlert className="size-3.5" /> {warnings.length} {warnings.length === 1 ? "batch" : "batches"} failed — the rest of the
            scan is unaffected.
          </p>
          {warnings.slice(0, 3).map((w, i) => (
            <p key={i} className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              {w}
            </p>
          ))}
        </div>
      )}
    </>
  );
}
