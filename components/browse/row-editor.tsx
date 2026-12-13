"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { TableMeta } from "./use-table-meta";
import { effectiveKey, NUMERIC_UDTS } from "@/lib/introspect/heuristics";
import { dataApiUrl } from "./data-api";
import { toInputValue } from "./row-editor-value";
import { RowEditorField } from "./row-editor-field";
import { Button } from "@/components/button";
import { Button as UiButton } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { History, Save, Trash2 } from "lucide-react";
import { JsonEditor } from "@/components/ui/sql-editor";
import { useConfirm } from "@/hooks/alert";
import { useKey } from "@/hooks/key";
import { useUndo } from "@/hooks/undo";
import { RowHistoryDrawer } from "./row-history-drawer";
import { fetchRowHistory, rowHistoryKey, useRowHistory } from "./hooks";
import { invalidateRows, invalidateRecord, invalidateRelated } from "./data-queries";
import type { HistoryRow } from "@/lib/types";
import { toCsvLine } from "@/lib/csv";

export interface RowEditorFormProps {
  meta: TableMeta;
  row: Record<string, unknown> | null;
  duplicateFrom?: Record<string, unknown> | null;
  editorMode?: "fields" | "json";
  onDone(): void;
  cancel?: ReactNode;
  onCancel?(): void;
}

export function RowEditorForm({
  meta,
  row,
  duplicateFrom,
  editorMode = "fields",
  onDone,
  cancel: cancelSlot,
  onCancel,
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
  const [historyOpen, setHistoryOpen] = useState(false);

  const touchedRef = useRef<Set<string>>(touched);
  useEffect(() => {
    touchedRef.current = touched;
  }, [touched]);

  function populate(source: Record<string, unknown> | null) {
    const init: Record<string, string | string[]> = {};
    for (const cm of editable) {
      const clear = !!duplicateFrom && !row && effectiveKey(meta.table).includes(cm.col.name);
      init[cm.col.name] = source && !clear ? toInputValue(cm, source[cm.col.name]) : cm.widget === "tag" || cm.widget === "csv" ? [] : "";
    }
    setValues(() => init);
    setJsonText(JSON.stringify(source ?? {}, null, 2));
  }

  useEffect(() => {
    if (touchedRef.current.size > 0) return;
    populate(row ?? duplicateFrom ?? null);
    setTouched(() => (duplicateFrom && !row ? new Set(editable.map((cm) => cm.col.name)) : new Set()));
    setError(null);
  }, [row, duplicateFrom, meta.table.name]);

  function fillFromHistory(data: Record<string, unknown>) {
    populate(data);
    setTouched(() => new Set(editable.map((cm) => cm.col.name)));
    setError(null);
  }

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
        case "csv": {
          const arr = Array.isArray(raw) ? raw : [];
          data[name] = arr.length ? toCsvLine(arr) : null;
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
      invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
      invalidateRecord(qc);
      invalidateRelated(qc);
      if (pk) useRowHistory.invalidate(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name, pk });
      onDone();
    },
    onError: (e: Error) => setError(e.message),
  });

  const del = useMutation({
    mutationFn: async () => {
      await request.del(dataApiUrl({ connection: meta.connection, table: meta.table.name, path: "row", schema: meta.schema }), { pk });
    },
    onSuccess: () => {
      invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
      onDone();
    },
    onError: (e: Error) => setError(e.message),
  });

  const rowHistoryParams = { connection: meta.connection, schema: meta.schema, table: meta.table.name, pk: pk! };
  const [undoEntry, undo] = useUndo<HistoryRow>(
    ({ signal }) => fetchRowHistory(rowHistoryParams, { signal }),
    rowHistoryKey(rowHistoryParams),
    { enabled: !isCreate },
  );

  useEffect(() => {
    if (undoEntry?.data) fillFromHistory(undoEntry.data);
  }, [undoEntry]);

  useKey("z", undo, { meta: true, enabled: !isCreate });
  useKey("h", () => setHistoryOpen(true), { meta: true, enabled: !isCreate });
  useKey("Escape", () => onCancel?.(), { enabled: !!onCancel && !historyOpen });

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
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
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
        {!isCreate && (
          <Button
            type="button"
            variant="destructive"
            disabled={del.isPending}
            onClick={async () => {
              if (await confirmDelete("Delete this row?")) del.mutate();
            }}
          >
            <Trash2 className="size-3.5" />
            Delete
          </Button>
        )}
        {!isCreate && (
          <UiButton type="button" variant="secondary" title="History (⌘H)" onClick={() => setHistoryOpen(true)}>
            <History className="size-3.5" />
            History
          </UiButton>
        )}
        <ButtonGroup>
          {cancelSlot}
          <Button
            type="submit"
            disabled={save.isPending || (editorMode === "json" ? !!jsonModeError : hasInvalidJson)}
            onClick={() => save.mutate()}
          >
            <Save className="size-3.5" />
            {save.isPending ? "Saving…" : isCreate ? "Create row" : "Save"}
          </Button>
        </ButtonGroup>
      </div>
      {!isCreate && pk && (
        <RowHistoryDrawer open={historyOpen} onOpenChange={setHistoryOpen} meta={meta} pk={pk} onRestore={fillFromHistory} />
      )}
    </form>
  );
}
