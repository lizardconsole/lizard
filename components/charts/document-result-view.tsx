"use client";

import { memo } from "react";
import type { ResultViewProps } from "@/components/charts/result-card-views";
import { DocumentTree } from "@/components/browse/document-tree";
import { LazyList } from "@/components/lazy-list";

const LINE_HEIGHT = 20;

interface DocumentCardProps {
  row: Record<string, unknown>;
}

const DocumentCard = memo(function DocumentCard({ row }: DocumentCardProps) {
  return (
    <div className="panel px-3 py-2 font-mono text-[12.5px] leading-5">
      <DocumentTree value={row} expandAll={false} />
    </div>
  );
});

export function DocumentResultView({ result, height }: ResultViewProps) {
  const list = (
    <LazyList
      count={result.rows.length}
      estimateHeight={(result.columns.length + 3) * LINE_HEIGHT}
      gap={8}
      render={(index) => {
        const row = result.rows[index];
        return row && <DocumentCard row={row} />;
      }}
    />
  );
  if (!height) return list;
  return (
    <div className="min-h-0 overflow-y-auto scrollbar-thin" style={{ height }}>
      {list}
    </div>
  );
}
