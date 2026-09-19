"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { TableMeta } from "./use-table-meta";
import { effectiveKey, NUMERIC_UDTS } from "@/lib/introspect/heuristics";
import { dataApiUrl } from "./data-api";
import { useFreshRow } from "./use-fresh-row";
import { toInputValue } from "./row-editor-value";
import { RowEditorField } from "./row-editor-field";
import { RowEditorModeToggle } from "./row-editor-mode-toggle";
import { Button } from "@/components/button";
import { JsonEditor } from "@/components/ui/sql-editor";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import { Dialog as ResizableDialog } from "@/components/dialog";
import { Loader2 } from "lucide-react";
import { useConfirm } from "@/hooks/alert";

interface Props {
  meta: TableMeta;
  row: Record<string, unknown> | null;
  duplicateFrom?: Record<string, unknown> | null;
  refetchOnOpen?: boolean;
  pageHref?: string;
  onClose: () => void;
}

export interface RowEditorFormProps {
  meta: TableMeta;
  row: Record<string, unknown> | null;
  duplicateFrom?: Record<string, unknown> | null;
  editorMode?: "fields" | "json";
  onDone: () => void;
  cancel?: ReactNode;
}

export function RowEditorForm({
  meta,
  row,
  duplicateFrom,
  editorMode = "fields",
  onDone,
  cancel: cancelSlot,
}: RowEditorFormProps) {
  const qc = useQueryClient();
  const confirmDelete = useConfirm({ confirmLabel: "Delete row" });
  const formId = useId();
  const isCreate = row === null;
  const editable = meta.columns;
  const [values, setValues] = useImmerState<Record<string, string | string[]>>({});
  const [touched, setTouched] = useImmerState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [jsonErrors, setJsonErrors] = useImmerState<Record<string, string>>({});
  const [jsonText, setJsonText] = useState("");

  const touchedRef = useRef<Set<string>>(touched);
  useEffect(() => {
    touchedRef.current = touched;
  }, [touched]);

  useEffect(() => {
    if (touchedRef.current.size > 0) return;
    const source = row ?? duplicateFrom ?? null;
    const init: Record<string, string | string[]> = {};
    for (const cm of editable) {
      const clear = !!duplicateFrom && !row && effectiveKey(meta.table).includes(cm.col.name);
      init[cm.col.name] = source && !clear ? toInputValue(cm, source[cm.col.name]) : cm.widget === "tag" ? [] : "";
    }
    setValues(() => init);
    setJsonText(JSON.stringify(source ?? {}, null, 2));
    setTouched(() => (duplicateFrom && !row ? new Set(Object.keys(init)) : new Set()));
    setError(null);
  }, [row, duplicateFrom, meta.table.name]);

  const rowKey = effectiveKey(meta.table);
  const pk = useMemo(() => {
    if (!row) return null;
    const obj: Record<string, unknown> = {};
    for (const k of rowKey) obj[k] = row[k];
    return obj;
  }, [row, rowKey]);

  const buildPayload = () => {
    if (editorMode === "json") {
      if (jsonModeError) return null;
      return JSON.parse(jsonText) as Record<string, unknown>;
    }
    const data: Record<string, unknown> = {};
    const errs: Record<string, string> = {};
    for (const cm of editable) {
      const name = cm.col.name;
      if (cm.readonly) continue;
      if (!isCreate && !touched.has(name)) continue;
      const raw = values[name] ?? "";
      const isEmpty = Array.isArray(raw) ? raw.length === 0 : raw === "";
      if (isEmpty && cm.required && cm.widget !== "toggle") {
        errs[name] = "Required";
        continue;
      }
      if (isEmpty && cm.widget !== "toggle") {
        if (isCreate && cm.col.default !== null) continue;
        data[name] = null;
        continue;
      }
      switch (cm.widget) {
        case "toggle":
          data[name] = raw === "true";
          break;
        case "number":
          data[name] = raw === "" ? null : Number(raw);
          break;
        case "json":
          try {
            data[name] = JSON.parse(raw as string);
          } catch {
            errs[name] = "Invalid JSON";
          }
          break;
        case "array": {
          let arr: unknown[] = [];
          try {
            arr = raw ? JSON.parse(raw as string) : [];
          } catch {}
          data[name] = arr.length ? arr : null;
          break;
        }
        case "tag": {
          const arr = Array.isArray(raw) ? raw : [];
          data[name] = arr.length ? arr : null;
          break;
        }
        case "bytea":
          continue;
        case "autocomplete":
          data[name] = NUMERIC_UDTS.has(cm.col.udtName) ? Number(raw) : raw;
          break;
        default:
          data[name] = raw;
      }
    }
    setJsonErrors(() => errs);
    return Object.keys(errs).length ? null : data;
  };

  const save = useMutation({
    mutationFn: async () => {
      const data = buildPayload();
      if (!data) throw new Error("Fix the highlighted fields");
      const url = (path?: string) =>
        dataApiUrl({
          connection: meta.connection,
          table: meta.table.name,
          schema: meta.schema,
          ...(path !== undefined && { path }),
        });
      return isCreate
        ? await request.post(url(), data)
        : await request.patch(url("row"), {
            pk,
            data,
            expectedUpdatedAt: meta.updatedAtColumn && row ? row[meta.updatedAtColumn] : undefined,
          });
    },
    onSuccess: () => {
      qc.invalidateQueries({
        queryKey: ["rows", meta.connection, meta.schema, meta.table.name],
      });
      qc.invalidateQueries({ queryKey: ["record"] });
      qc.invalidateQueries({ queryKey: ["related"] });
      onDone();
    },
    onError: (e: Error) => setError(e.message),
  });

  const del = useMutation({
    mutationFn: async () => {
      await request.del(
        dataApiUrl({ connection: meta.connection, table: meta.table.name, path: "row", schema: meta.schema }),
        { pk },
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({
        queryKey: ["rows", meta.connection, meta.schema, meta.table.name],
      });
      onDone();
    },
    onError: (e: Error) => setError(e.message),
  });

  const setVal = (name: string, v: string | string[]) => {
    setValues((s) => {
      s[name] = v;
    });
    setTouched((s) => {
      s.add(name);
    });
  };

  function setJsonValidity(name: string, raw: string) {
    const trimmed = raw.trim();
    let invalid = false;
    if (trimmed !== "") {
      try {
        JSON.parse(trimmed);
      } catch {
        invalid = true;
      }
    }
    setJsonErrors((s) => {
      if (invalid) s[name] = "Invalid JSON";
      else delete s[name];
    });
  }
  const hasInvalidJson = editable.some((cm) => cm.widget === "json" && jsonErrors[cm.col.name] === "Invalid JSON");

  const jsonModeError = ((): string | null => {
    const trimmed = jsonText.trim();
    if (trimmed === "") return "Required";
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return "Invalid JSON";
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return "Must be a JSON object";
    return null;
  })();

  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin p-1 -m-1">
        {editorMode === "json" ? (
          <div className="flex flex-col gap-1.5 h-full">
            <JsonEditor value={jsonText} onChange={setJsonText} minRows={18} className="h-full" />
            {jsonModeError && (
              <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
                {jsonModeError}
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-4">
            {editable.map((cm) => {
              const name = cm.col.name;
              return (
                <RowEditorField
                  key={name}
                  meta={meta}
                  cm={cm}
                  row={row}
                  value={values[name] ?? ""}
                  fieldId={`${formId}-${name}`}
                  error={jsonErrors[name]}
                  onChange={(next) => setVal(name, next)}
                  onJsonChange={(next) => {
                    setVal(name, next);
                    setJsonValidity(name, next);
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <p
          className="mt-4 text-[13px] rounded-md border px-3 py-2"
          style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
        >
          {error}
        </p>
      )}

      <div className="mt-6 flex items-center justify-end gap-2">
        {cancelSlot}
        <Button
          disabled={save.isPending || (editorMode === "json" ? !!jsonModeError : hasInvalidJson)}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving…" : isCreate ? "Create row" : "Save"}
        </Button>
        {!isCreate && (
          <Button
            variant="destructive"
            disabled={del.isPending}
            onClick={async () => {
              if (await confirmDelete("Delete this row?")) del.mutate();
            }}
          >
            Delete
          </Button>
        )}
      </div>
    </>
  );
}

export function RowEditor({ meta, row: initialRow, duplicateFrom, refetchOnOpen, pageHref, onClose }: Props) {
  const rowKeyCols = effectiveKey(meta.table);
  const initialPk = useMemo(() => {
    if (!initialRow) return null;
    const obj: Record<string, unknown> = {};
    for (const k of rowKeyCols) obj[k] = initialRow[k];
    return obj;
  }, [initialRow, rowKeyCols.join(",")]);

  const {
    data: freshRow,
    error: freshRowError,
    isFetching: freshRowLoading,
  } = useFreshRow(meta.connection, meta.schema, meta.table.name, initialPk, !!refetchOnOpen);

  const row = refetchOnOpen ? (freshRow ?? initialRow) : initialRow;
  const isCreate = row === null;

  const [open, setOpen] = useState(true);
  const [editorMode, setEditorMode] = useState<"fields" | "json">("fields");
  const close = () => {
    setOpen(false);
    setTimeout(onClose, 200);
  };

  if (refetchOnOpen && initialRow && freshRowError) {
    return (
      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent className="top-[5vh] translate-y-0">
          <DialogHeader>
            <DialogTitle>Couldn&apos;t load this row</DialogTitle>
          </DialogHeader>
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {(freshRowError as Error).message || "It may have been deleted since you last saw it."}
          </p>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <ResizableDialog
      open={open}
      onOpenChange={(v) => !v && close()}
      title={
        <span className="flex items-center gap-2 pr-8">
          {isCreate ? `New ${meta.label} row` : `Edit ${meta.label}`}
          {refetchOnOpen && freshRowLoading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
        </span>
      }
      resizable
      width={880}
      height="min(85vh, 900px)"
      minWidth={480}
      minHeight={320}
      className="flex flex-col gap-3 rounded-xl"
    >
      {(pageHref || meta.engine === "mongo") && (
        <div className="absolute top-2 right-10 z-10 flex items-center gap-1.5">
          {meta.engine === "mongo" && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12px]"
              onClick={() => setEditorMode((m) => (m === "fields" ? "json" : "fields"))}
            >
              {editorMode === "json" ? "Switch to fields" : "Switch to JSON"}
            </Button>
          )}
          {pageHref && <RowEditorModeToggle meta={meta} mode="dialog" href={pageHref} />}
        </div>
      )}
      <RowEditorForm
        meta={meta}
        row={row}
        editorMode={editorMode}
        onDone={close}
        {...(duplicateFrom !== undefined && { duplicateFrom })}
      />
    </ResizableDialog>
  );
}
