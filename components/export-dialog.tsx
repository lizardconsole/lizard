"use client";

// Export as CSV/JSON — format, which columns, and (table source only) a row
// limit and which FK columns to also emit a resolved "(label)" companion
// for (see app/api/data/crud.ts's runExport).
//
// Two sources, two very different execution paths behind the same dialog:
//  - "table": the browse grid's live table. Can be huge, so it's server-
//    driven — a small export streams straight back and this dialog awaits
//    it directly; a large one (see EXPORT_ROW_LIMIT) becomes a background
//    job instead. This dialog only registers that job (see
//    lib/exports/active-jobs) and closes immediately — components/
//    export-progress.tsx, mounted once in AppShell, is what actually polls
//    it to completion, so the job survives this dialog closing or the user
//    navigating away entirely.
//  - "result": an already-fetched QueryResult (AI/SQL Explorer). Already
//    capped at MAX_RESULT_ROWS and sitting in memory, so there's nothing to
//    stream or queue — format-conversion and download happen entirely
//    client-side (lib/csv.ts), no request at all.
import { useId, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { TableMeta } from "@/components/browse/use-table-meta";
import { dataApiUrl } from "@/components/browse/data-api";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import type { QueryResult } from "@/lib/types";
import { resultToCsv, resultToJson, downloadBlob } from "@/lib/csv";
import { useSignal } from "@/hooks/use-signal";
import { addActiveExportJob } from "@/lib/exports/active-jobs";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Format = "csv" | "json";

interface ExportQuery {
  sort?: string;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  search?: string;
}

export type ExportSource =
  | { kind: "table"; meta: TableMeta; visibleColumns: string[] | undefined; currentQuery: ExportQuery }
  | { kind: "result"; result: QueryResult; filename: string };

// One shape both sources reduce to for the Columns checklist — a table's
// ColumnMeta and a QueryResult's QueryResultColumn have nothing else in
// common structurally.
function columnOptions(source: ExportSource): { name: string; label: string }[] {
  return source.kind === "table"
    ? source.meta.columns.map((c) => ({ name: c.col.name, label: c.label }))
    : source.result.columns.map((c) => ({ name: c.name, label: c.name }));
}

async function triggerBlobDownload(res: Response, filename: string) {
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportDialog({ source, onClose }: { source: ExportSource; onClose: () => void }) {
  const id = useId();
  const [format, setFormat] = useState<Format>("csv");
  const [rowLimit, setRowLimit] = useState("10000");
  const [columns, setColumns] = useState<Set<string>>(() => {
    if (source.kind === "table") return new Set(source.visibleColumns ?? source.meta.columns.map((c) => c.col.name));
    return new Set(source.result.columns.map((c) => c.name));
  });
  const [labelColumns, setLabelColumns] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signal = useSignal();

  const fkColumns = source.kind === "table" ? source.meta.columns.filter((c) => c.ref !== null) : [];
  const filename =
    source.kind === "table"
      ? `${source.meta.resolvedSchema ? `${source.meta.resolvedSchema}.` : ""}${source.meta.table.name}.${format}`
      : source.filename.replace(/\.(csv|json)$/i, "") + `.${format}`;

  async function submit() {
    setError(null);

    if (source.kind === "result") {
      // Already in memory and already bounded (MAX_RESULT_ROWS) — no request,
      // no job, just build the file and hand it to the browser.
      const cols = [...columns];
      const content = format === "csv" ? resultToCsv(source.result, cols) : resultToJson(source.result, cols);
      downloadBlob(content, format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8", filename);
      onClose();
      return;
    }

    const meta = source.meta;
    setSubmitting(true);
    try {
      const res = await fetch(
        dataApiUrl({ connection: meta.connection, table: meta.table.name, path: "export", schema: meta.schema }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            format,
            rowLimit: Math.max(1, Number(rowLimit) || 0),
            columns: [...columns],
            labelColumns: [...labelColumns],
            ...source.currentQuery,
          }),
          signal: signal(),
        },
      );
      if (res.status === 202) {
        // Large export — hand the job off to the always-mounted global
        // tracker (components/export-progress.tsx) and close immediately,
        // rather than keeping this dialog open to poll it itself.
        const { jobId } = await res.json();
        addActiveExportJob({ jobId, label: filename });
        onClose();
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Export failed");
      }
      await triggerBlobDownload(res, filename);
      onClose();
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Export failed");
      setSubmitting(false);
    }
  }

  function toggleColumn(name: string) {
    setColumns((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleLabel(name: string) {
    setLabelColumns((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function handleClose() {
    signal.abort();
    onClose();
  }

  const title = source.kind === "table" ? `Export — ${source.meta.label}` : "Export result";

  return (
    <Dialog open onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="flex flex-col gap-3" style={{ width: 520, maxWidth: "95vw", maxHeight: "85vh" }}>
        <DialogTitle>{title}</DialogTitle>

        {submitting ? (
          <div
            className="flex flex-col items-center gap-2 py-8 text-[13px]"
            style={{ color: "var(--muted-foreground)" }}
          >
            <Loader2 className="size-5 animate-spin" />
            Starting…
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto scrollbar-thin space-y-4">
            <div>
              <label className="label">Format</label>
              <Tabs value={format} onValueChange={(v) => setFormat(v as Format)} className="w-fit">
                <TabsList>
                  <TabsTrigger value="csv">CSV</TabsTrigger>
                  <TabsTrigger value="json">JSON</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {source.kind === "table" && (
              <div>
                <label className="label" htmlFor={`${id}-row-limit`}>
                  Row limit
                </label>
                <Input
                  id={`${id}-row-limit`}
                  type="number"
                  min={1}
                  value={rowLimit}
                  onChange={(e) => setRowLimit(e.target.value)}
                  className="w-32"
                />
              </div>
            )}

            <div className={fkColumns.length > 0 ? "grid grid-cols-2 gap-4" : undefined}>
              <div>
                <label className="label">Columns</label>
                <div
                  className="max-h-40 overflow-y-auto scrollbar-thin space-y-1 rounded-md border p-2"
                  style={{ borderColor: "var(--border)" }}
                >
                  {columnOptions(source).map((c) => (
                    <label key={c.name} className="flex items-center gap-2 text-[13px] cursor-pointer select-none">
                      <Checkbox checked={columns.has(c.name)} onCheckedChange={() => toggleColumn(c.name)} />
                      {c.label}
                    </label>
                  ))}
                </div>
              </div>

              {fkColumns.length > 0 && (
                <div>
                  <label className="label">Related data</label>
                  <div
                    className="max-h-40 overflow-y-auto scrollbar-thin space-y-1 rounded-md border p-2"
                    style={{ borderColor: "var(--border)" }}
                  >
                    {fkColumns.map((c) => (
                      <label
                        key={c.col.name}
                        className="flex items-center gap-2 text-[13px] cursor-pointer select-none"
                      >
                        <Checkbox
                          checked={labelColumns.has(c.col.name)}
                          onCheckedChange={() => toggleLabel(c.col.name)}
                        />
                        Include {c.label} (label)
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}

        <DialogFooter>
          {!submitting && (
            <Button onClick={submit}>
              <Download className="size-3.5" /> Export
            </Button>
          )}
          <Button variant="secondary" onClick={handleClose}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
