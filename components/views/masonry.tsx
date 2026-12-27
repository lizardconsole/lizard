"use client";

import { memo, type MouseEvent } from "react";
import type { QueryResult } from "@/lib/types";
import { NullValue } from "@/components/browse/null-value";
import { DocumentTree } from "@/components/browse/document-tree";
import { isJSONDocument } from "@/components/browse/json-hover-preview";
import { LazyList } from "@/components/lazy-list";
import type { ResultViewProps } from "@/components/charts/result-card-views";

const CARD_PADDING = 24;

const FIELD_HEIGHT = 41;

type MasonryResultViewProps = Omit<ResultViewProps, "height">;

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

interface MasonryCardProps {
  row: Record<string, unknown>;
  columns: QueryResult["columns"];
  onRowClick: ResultViewProps["onRowClick"] | undefined;
}

const MasonryCard = memo(function MasonryCard({ row, columns, onRowClick }: MasonryCardProps) {
  return (
    <div
      onClick={() => onRowClick?.(row)}
      className={`panel flex w-full flex-col gap-1.5 p-3 text-left text-[12px] ${onRowClick ? "cursor-pointer hover:ring-1 hover:ring-inset hover:ring-primary" : ""}`}
    >
      {columns.map((column) => (
        <div key={column.name} className="min-w-0">
          <div className="truncate text-[11px] text-muted-foreground-faint">{column.name}</div>
          <MasonryField value={row[column.name]} />
        </div>
      ))}
    </div>
  );
});

export function MasonryResultView({ result, onRowClick }: MasonryResultViewProps) {
  return (
    <LazyList
      count={result.rows.length}
      estimateHeight={CARD_PADDING + result.columns.length * FIELD_HEIGHT}
      gap={12}
      minColumnWidth={240}
      render={(index) => {
        const row = result.rows[index];
        return row && <MasonryCard row={row} columns={result.columns} onRowClick={onRowClick} />;
      }}
    />
  );
}
