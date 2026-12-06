"use client";

import { useState } from "react";
import Papa from "papaparse";
import { config } from "@/config/client";
import { useSignal } from "@/hooks/signal";
import type { ImportFormat, ImportResult } from "@/lib/imports/result";
import { importFormatOf } from "@/lib/imports/format";
import { request } from "@/lib/request";
import { humanize } from "@/lib/introspect/heuristics";
import type { TableMeta } from "./use-table-meta";
import { dataApiUrl } from "./data-api";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/dialog";
import { DataSelect } from "@/components/ui/data-select";

const SKIP = "__skip__";
const PREVIEW_BYTES = 64 * 1024;
const PREVIEW_ROWS = 3;
const PREVIEW_OBJECTS = 50;

interface UploadProgress {
  loaded: number;
  total: number;
}

interface Preview {
  headers: string[];
  rows: string[][];
  total: number | null;
}

function cellText(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function objectsPreview(values: unknown[], total: number | null): Preview {
  const objects = values.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v));
  const headers = [...new Set(objects.slice(0, PREVIEW_OBJECTS).flatMap((o) => Object.keys(o)))];
  const rows = objects.slice(0, PREVIEW_ROWS).map((o) => headers.map((h) => cellText(o[h])));
  return { headers, rows, total };
}

async function readPreview(file: File, format: ImportFormat): Promise<Preview> {
  if (format === "json") {
    if (file.size > config.IMPORT_JSON_MAX_BYTES) {
      throw new Error(
        `JSON files over ${humanize.bytes(config.IMPORT_JSON_MAX_BYTES)} can't be imported — convert it to NDJSON (one object per line) or CSV`,
      );
    }
    const parsed: unknown = JSON.parse(await file.text());
    if (!Array.isArray(parsed)) throw new Error("JSON imports must be an array of objects");
    return objectsPreview(parsed, parsed.length);
  }

  const text = await file.slice(0, PREVIEW_BYTES).text();
  if (format === "csv") {
    const { data } = Papa.parse<string[]>(text, { skipEmptyLines: true, preview: PREVIEW_ROWS + 1 });
    const [head = [], ...rows] = data;
    return { headers: head.map((h, i) => (i === 0 ? h.replace(/^﻿/, "") : h)), rows, total: null };
  }

  const lines = text.split("\n");
  if (file.size > PREVIEW_BYTES) lines.pop();
  const objects = lines
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, PREVIEW_OBJECTS)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as unknown];
      } catch {
        return [];
      }
    });
  return objectsPreview(objects, null);
}

interface ImportDialogProps {
  meta: TableMeta;
  onClose(): void;
  onImported(): void;
}

export function ImportDialog({ meta, onClose, onImported }: ImportDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<ImportFormat>("csv");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signal = useSignal();

  const importing = progress !== null && result === null && error === null;
  const columns = meta.columns.filter((c) => !c.readonly);
  const columnOptions = [{ value: SKIP, label: "— skip —" }, ...columns.map((c) => ({ value: c.col.name, label: c.label }))];

  async function onFile(picked: File) {
    setError(null);
    setResult(null);
    const detected = importFormatOf(picked.name);
    if (!detected) {
      setError("Choose a .csv, .ndjson, .jsonl or .json file");
      return;
    }
    try {
      const next = await readPreview(picked, detected);
      if (next.headers.length === 0) {
        setError("No columns found in the file");
        return;
      }
      const auto: Record<string, string> = {};
      for (const h of next.headers) {
        const hit = columns.find((c) => c.col.name.toLowerCase() === h.trim().toLowerCase());
        auto[h] = hit ? hit.col.name : SKIP;
      }
      setFile(picked);
      setFormat(detected);
      setPreview(next);
      setMapping(auto);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file");
    }
  }

  async function doImport() {
    if (!file) return;
    const active = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== SKIP));
    const body = new Blob([JSON.stringify(active) + "\n", file]);
    setError(null);
    setFinishing(false);
    setProgress({ loaded: 0, total: body.size });
    try {
      const url = dataApiUrl({
        connection: meta.connection,
        table: meta.table.name,
        path: "import",
        schema: meta.schema,
      });
      for await (const update of request.post.progress<ImportResult>(url, body, { signal: signal(), params: { format } })) {
        if (update.type === "upload") setProgress({ loaded: update.loaded, total: update.total || body.size });
        else if (update.type === "uploaded") setFinishing(true);
        else setResult(update.body);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        setError("Import cancelled. Rows committed before cancelling were kept.");
      } else {
        setError(e instanceof Error ? e.message : "Import failed");
      }
    } finally {
      onImported();
    }
  }

  function handleClose() {
    signal.abort();
    onClose();
  }

  const mappedCount = preview ? Object.values(mapping).filter((v) => v !== SKIP).length : 0;
  const uploaded = progress && progress.total > 0 ? Math.min(100, (progress.loaded / progress.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="flex flex-col gap-3" style={{ width: 640, maxWidth: "95vw", maxHeight: "85vh" }}>
        <DialogTitle>Import — {meta.label}</DialogTitle>

        {!preview ? (
          <div className="space-y-2">
            <input
              type="file"
              accept=".csv,text/csv,.ndjson,.jsonl,application/x-ndjson,.json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
              }}
            />
            <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
              CSV and NDJSON (one JSON object per line) stream in at any size. JSON arrays are limited to{" "}
              {humanize.bytes(config.IMPORT_JSON_MAX_BYTES)}.
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto scrollbar-thin space-y-3">
            <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
              {file?.name} · {humanize.bytes(file?.size ?? 0)}
              {preview.total !== null && ` · ${preview.total.toLocaleString()} row${preview.total === 1 ? "" : "s"}`} · map each field to a
              table column ({mappedCount} mapped)
            </p>
            <div className="space-y-1.5">
              {preview.headers.map((h) => (
                <div key={h} className="flex items-center gap-2">
                  <span className="w-40 shrink-0 truncate code text-[12.5px]" title={h}>
                    {h}
                  </span>
                  <span style={{ color: "var(--muted-foreground-faint)" }}>→</span>
                  <DataSelect
                    items={columnOptions}
                    value={columnOptions.find((o) => o.value === (mapping[h] ?? SKIP)) ?? null}
                    onChange={(o) => setMapping((m) => ({ ...m, [h]: o?.value ?? SKIP }))}
                    disabled={importing || result !== null}
                    className="flex-1"
                  />
                </div>
              ))}
            </div>

            {preview.rows.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: "var(--muted-foreground-faint)" }}>
                  Preview (first {preview.rows.length} rows)
                </div>
                <div className="text-[12px] space-y-1">
                  {preview.rows.map((r, i) => (
                    <div key={i} className="code truncate" style={{ color: "var(--muted-foreground-faint)" }}>
                      {r.join(" · ")}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {importing && progress && (
              <div className="space-y-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--muted)" }}>
                  <div className="h-full transition-[width]" style={{ width: `${uploaded}%`, background: "var(--primary)" }} />
                </div>
                <p className="text-[12px] tabular-nums" style={{ color: "var(--muted-foreground)" }}>
                  {finishing
                    ? "Finishing the last rows…"
                    : `${humanize.bytes(progress.loaded)} of ${humanize.bytes(progress.total)} imported (${Math.floor(uploaded)}%)`}
                </p>
              </div>
            )}

            {result && (
              <div className="text-[13px]">
                <p style={{ color: "var(--success)" }}>
                  Imported {result.inserted.toLocaleString()} row{result.inserted === 1 ? "" : "s"}.
                </p>
                {result.stoppedEarly && (
                  <p className="mt-1" style={{ color: "var(--destructive)" }}>
                    Stopped after {result.errorCount.toLocaleString()} failed rows — check the column mapping. Rows imported before stopping
                    were kept.
                  </p>
                )}
                {result.errorCount > 0 && (
                  <div className="mt-1" style={{ color: "var(--destructive)" }}>
                    <p>{result.errorCount.toLocaleString()} row(s) failed:</p>
                    <ul className="ml-4 list-disc">
                      {result.errors.slice(0, 10).map((e, i) => (
                        <li key={i}>
                          row {(e.row + 1).toLocaleString()}: {e.message}
                        </li>
                      ))}
                    </ul>
                    {result.errorCount > 10 && <p>…and {(result.errorCount - 10).toLocaleString()} more</p>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {error && (
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}

        <DialogFooter>
          {preview && !result && !importing && (
            <Button disabled={mappedCount === 0} onClick={doImport}>
              {preview.total !== null ? `Import ${preview.total.toLocaleString()} rows` : "Import"}
            </Button>
          )}
          {importing ? (
            <Button variant="destructive" onClick={() => signal.abort()}>
              Cancel import
            </Button>
          ) : (
            <Button variant="secondary" onClick={handleClose}>
              {result ? "Close" : "Cancel"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
