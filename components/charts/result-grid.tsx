"use client";

import { memo, useState } from "react";
import { Maximize2 } from "lucide-react";
import type { QueryResult } from "@/lib/types";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { DialogRoot as Dialog, DialogContent, DialogTitle } from "@/components/dialog";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/copy-button";
import { ButtonGroup } from "@/components/ui/button-group";
import { JSONCode } from "@/components/browse/json-code";
import { DocumentTree } from "@/components/browse/document-tree";
import { formatCell } from "@/components/browse/use-table-meta";
import { isJSONDocument, JSONHoverPreview } from "@/components/browse/json-hover-preview";
import { cn } from "@/lib/utils";

interface ResultGridProps {
  result: QueryResult;
  maxRows?: number;
  maxHeight?: number | string;
  onRowClick?(row: Record<string, unknown>): void;
  showFooter?: boolean;
}

export const ResultGrid = memo(function ResultGrid({ result, maxRows = 100, maxHeight, onRowClick, showFooter = true }: ResultGridProps) {
  const rows = result.rows.slice(0, maxRows);
  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(null);
  return (
    <div className="h-full flex flex-col min-h-0">
      <div
        className="bg-card border border-border rounded-xl overflow-x-auto overflow-y-auto scrollbar-thin flex-1 min-h-0"
        style={maxHeight !== undefined ? { maxHeight } : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow>
              {result.columns.map((c) => (
                <TableHead key={c.name} title={c.type}>
                  {c.name}
                </TableHead>
              ))}
              <TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => (
              <TableRow
                key={i}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn("group", onRowClick && "cursor-pointer hover:bg-muted/50")}
              >
                {result.columns.map((c) => {
                  const v = row[c.name];
                  const f = formatCell(v);
                  return (
                    <TableCell
                      key={c.name}
                      title={isJSONDocument(v) ? undefined : String(v ?? "")}
                      style={{ color: f.muted ? "var(--muted-foreground-faint)" : "var(--foreground)" }}
                    >
                      <JSONHoverPreview value={v} title={c.name}>
                        {f.icon ?? f.text}
                      </JSONHoverPreview>
                    </TableCell>
                  );
                })}
                <TableCell>
                  <button
                    type="button"
                    title="View row"
                    className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailRow(row);
                    }}
                  >
                    <Maximize2 className="size-3" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length === 0 && <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">No rows returned.</p>}
      </div>
      {showFooter && (
        <div className="flex gap-3 mt-1.5 text-[12px] text-muted-foreground-faint">
          <span>
            {result.rowCount.toLocaleString()} rows{result.truncated && " (truncated at cap)"}
          </span>
          <span>{result.duration} ms</span>
          {result.rowCount > maxRows && <span>showing first {maxRows}</span>}
        </div>
      )}
      <RowDetailDialog row={detailRow} onClose={() => setDetailRow(null)} />
    </div>
  );
});

interface RowDetailDialogProps {
  row: Record<string, unknown> | null;
  onClose(): void;
}

export function RowDetailDialog({ row, onClose }: RowDetailDialogProps) {
  const [raw, setRaw] = useState(false);
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        resizable
        width="min(90vw, 1100px)"
        height="min(60vh, 640px)"
        minWidth={360}
        minHeight={200}
        className="flex flex-col gap-0 rounded-xl bg-card"
      >
        <div className="flex items-center gap-2 mb-4 pr-6">
          <DialogTitle className="text-[16px] font-semibold">Row details</DialogTitle>
          <span className="flex-1" />
          <ButtonGroup>
            {row && <CopyButton text={JSON.stringify(row, null, 2)} />}
            <Button variant="secondary" size="sm" onClick={() => setRaw((r) => !r)}>
              {raw ? "Show structured" : "Show raw JSON"}
            </Button>
          </ButtonGroup>
        </div>
        <div className="flex-1 min-h-0 overflow-auto scrollbar-thin pr-1 text-[13.5px]">
          {row &&
            (raw ? (
              <JSONCode value={JSON.stringify(row, null, 2)} lineNumbers />
            ) : (
              <div className="font-mono text-[12.5px]">
                <DocumentTree value={row} expandAll />
              </div>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
