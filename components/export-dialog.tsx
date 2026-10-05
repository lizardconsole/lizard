"use client";

import { useId, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { TableMeta } from "@/components/browse/use-table-meta";
import { dataApiUrl } from "@/components/browse/data-api";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import type { QueryResult } from "@/lib/types";
import { resultToCsv, resultToJson, downloadBlob } from "@/lib/csv";
import { useSignal } from "@/hooks/signal";
import { request } from "@/lib/request";
import { startBrowserDownload } from "@/lib/exports/download";
import { addExportStream } from "@/lib/exports/active-streams";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface ColumnOption {
  name: string;
  label: string;
}

type Format = "csv" | "json";

interface ExportQuery {
  sort: string | undefined;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  search?: string;
}

export type ExportSource =
  | { kind: "table"; meta: TableMeta; visibleColumns: string[] | undefined; currentQuery: ExportQuery }
  | { kind: "result"; result: QueryResult; filename: string };

interface ExportStartResponse {
  token: string;
  downloadUrl: string;
}

function columnOptions(source: ExportSource): ColumnOption[] {
  return source.kind === "table"
    ? source.meta.columns.map((c) => ({ name: c.col.name, label: c.label }))
    : source.result.columns.map((c) => ({ name: c.name, label: c.name }));
}

interface ExportDialogProps {
  source: ExportSource;
  onClose(): void;
}

export function ExportDialog({ source, onClose }: ExportDialogProps) {
  const id = useId();
  const [format, setFormat] = useState<Format>("csv");
  const [rowLimit, setRowLimit] = useState("");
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
      const cols = [...columns];
      const content = format === "csv" ? resultToCsv(source.result, cols) : resultToJson(source.result, cols);
      downloadBlob(content, format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8", filename);
      onClose();
      return;
    }

    const meta = source.meta;
    const limit = Number(rowLimit);
    setSubmitting(true);
    try {
      const { token, downloadUrl } = await request.post<ExportStartResponse>(
        dataApiUrl({ connection: meta.connection, table: meta.table.name, path: "export", schema: meta.schema }),
        {
          format,
          ...(rowLimit.trim() !== "" && limit > 0 ? { rowLimit: Math.floor(limit) } : {}),
          columns: [...columns],
          labelColumns: [...labelColumns],
          ...source.currentQuery,
        },
        { signal: signal() },
      );
      addExportStream(token, filename);
      startBrowserDownload(downloadUrl, filename);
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
          <div className="flex flex-col items-center gap-2 py-8 text-[13px]" style={{ color: "var(--muted-foreground)" }}>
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
                  placeholder="All rows"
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
                      <label key={c.col.name} className="flex items-center gap-2 text-[13px] cursor-pointer select-none">
                        <Checkbox checked={labelColumns.has(c.col.name)} onCheckedChange={() => toggleLabel(c.col.name)} />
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
