"use client";

import type { ResultViewProps } from "@/components/charts/result-card-views";
import { DocumentTree } from "@/components/browse/document-tree";

export function DocumentResultView({ result, height }: ResultViewProps) {
  return (
    <div
      className={`flex flex-col gap-2 min-h-0 overflow-y-auto scrollbar-thin ${height ? "" : "h-full"}`}
      style={height ? { height } : undefined}
    >
      {result.rows.map((row, index) => (
        <div key={index} className="panel px-3 py-2 font-mono text-[12.5px] leading-5">
          <DocumentTree value={row} expandAll={false} />
        </div>
      ))}
    </div>
  );
}
