"use client";

import { useState } from "react";
import { Maximize2 } from "lucide-react";
import type { QueryResult } from "@/lib/types";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { JsonView, JsonSyntax } from "@/components/browse/json-view";
import { formatCell } from "@/components/browse/useTableMeta";
import { cn } from "@/lib/utils";

export function ResultGrid({
  result,
  maxRows = 100,
  maxHeight = 420,
  onRowClick,
}: {
  result: QueryResult;
  maxRows?: number;
  // Bounded contexts (a dashboard panel) pass their real available pixel
  // height so the scroll region can't spill past the card; unbounded ones
  // (AI console, panel-preview modal) keep the 420px default. A CSS length
  // string (e.g. a vh-based value) works too — Explore's SQL tab uses one so
  // the grid claims most of the viewport instead of a fixed guess.
  maxHeight?: number | string;
  // Set (by a panel with spec.linkTo) to make rows clickable — mirrors
  // DataGrid's onRowClick/rowClickable in components/browse/data-grid.tsx.
  onRowClick?: (row: Record<string, unknown>) => void;
}) {
  const rows = result.rows.slice(0, maxRows);
  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(null);
  return (
    <div>
      <div
        className="bg-card border border-border rounded-xl overflow-x-auto scrollbar-thin"
        style={{ maxHeight, overflowY: "auto" }}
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
                  // No column metadata for an ad hoc SQL result (unlike the
                  // browse grid's TableMeta) — formatCell without a widget
                  // still gets consistent null/boolean/array/date formatting.
                  const f = formatCell(v);
                  return (
                    <TableCell
                      key={c.name}
                      title={String(v ?? "")}
                      style={{ color: f.muted ? "var(--muted-foreground-faint)" : "var(--foreground)" }}
                    >
                      {f.icon ?? f.text}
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
        {rows.length === 0 && (
          <p className="px-4 py-6 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            No rows returned.
          </p>
        )}
      </div>
      <div className="flex gap-3 mt-1.5 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
        <span>
          {result.rowCount.toLocaleString()} rows{result.truncated && " (truncated at cap)"}
        </span>
        <span>{result.durationMs} ms</span>
        {result.rowCount > maxRows && <span>showing first {maxRows}</span>}
      </div>
      <RowDetailDialog row={detailRow} onClose={() => setDetailRow(null)} />
    </div>
  );
}

function RowDetailDialog({ row, onClose }: { row: Record<string, unknown> | null; onClose: () => void }) {
  const [raw, setRaw] = useState(false);
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton
        className="top-[5vh] translate-y-0 flex flex-col resize overflow-auto gap-0 rounded-xl"
        style={{
          background: "var(--card)",
          width: "min(90vw, 1100px)",
          height: "min(60vh, 640px)",
          minWidth: 360,
          minHeight: 200,
          maxWidth: "95vw",
          maxHeight: "90vh",
        }}
      >
        <div className="flex items-center gap-2 mb-4 pr-6">
          <DialogTitle className="text-[16px] font-semibold">Row details</DialogTitle>
          <span className="flex-1" />
          <Button variant="secondary" size="sm" onClick={() => setRaw((r) => !r)}>
            {raw ? "Show structured" : "Show raw JSON"}
          </Button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto scrollbar-thin pr-1 text-[13.5px]">
          {row &&
            (raw ? (
              <pre className="code text-[12px] whitespace-pre-wrap" style={{ color: "var(--foreground)" }}>
                <JsonSyntax text={JSON.stringify(row, null, 2)} />
              </pre>
            ) : (
              <JsonView value={row} />
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
