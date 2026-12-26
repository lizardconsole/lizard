"use client";

import type { QueryResult } from "@/lib/types";
import { ShadowDom } from "@/components/ui/shadow-dom";

export interface HTMLResultViewProps {
  field: string;
  result: QueryResult;
  height?: number | string;
}

export function HTMLResultView({ field, result, height = "100%" }: HTMLResultViewProps) {
  if (!result.columns.some((c) => c.name === field)) {
    return <p className="text-[12.5px] py-6 text-center text-muted-foreground-faint">HTML column isn’t in this result.</p>;
  }
  const blocks = result.rows.map((row) => row[field]).filter((v): v is string => typeof v === "string" && v.trim() !== "");
  if (blocks.length === 0) {
    return <p className="text-[12.5px] py-6 text-center text-muted-foreground-faint">No HTML to show.</p>;
  }
  return (
    <div className="overflow-auto scrollbar-thin divide-y divide-border" style={{ height }}>
      {blocks.map((html, i) => (
        <ShadowDom key={i} html={html} className="block py-2 first:pt-0" />
      ))}
    </div>
  );
}
