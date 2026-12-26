"use client";

import type { MouseEvent } from "react";
import { NullValue } from "@/components/browse/null-value";
import { DocumentTree } from "@/components/browse/document-tree";
import { isJSONDocument } from "@/components/browse/json-hover-preview";
import type { ResultViewProps } from "@/components/charts/result-card-views";

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function stopRowClick(e: MouseEvent) {
  e.stopPropagation();
}

interface MasonryFieldProps {
  value: unknown;
}

function MasonryField({ value }: MasonryFieldProps) {
  if (isJSONDocument(value)) {
    return (
      <div className="font-mono text-[11.5px]" onClick={stopRowClick}>
        <DocumentTree value={value} expandAll={false} />
      </div>
    );
  }
  return <div className="wrap-break-word text-foreground">{text(value) || <NullValue />}</div>;
}

export function MasonryResultView({ result, height, onRowClick }: ResultViewProps) {
  return (
    <div className={`min-h-0 overflow-y-auto scrollbar-thin pr-1 pb-1 ${height ? "" : "h-full"}`} style={height ? { height } : undefined}>
      <div className="columns-[15rem] gap-3">
        {result.rows.map((row, i) => (
          <div
            key={i}
            onClick={() => onRowClick?.(row)}
            className={`panel mb-3 flex w-full break-inside-avoid flex-col gap-1.5 p-3 text-left text-[12px] ${onRowClick ? "cursor-pointer hover:ring-1 hover:ring-inset hover:ring-primary" : ""}`}
          >
            {result.columns.map((column) => (
              <div key={column.name} className="min-w-0">
                <div className="truncate text-[11px] text-muted-foreground-faint">{column.name}</div>
                <MasonryField value={row[column.name]} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
