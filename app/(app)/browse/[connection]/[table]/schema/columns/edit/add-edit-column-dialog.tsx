"use client";

import { useEffect, useId, useState } from "react";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/button";
import { WidgetSelect, type WidgetOption } from "@/components/browse/widget-select";
import { validateComputedColumn } from "@/components/browse/save-override";
import { createQuerySchema } from "@/hooks/query-schema";
import { widgets, widgetIcons } from "@/lib/data/widgets";
import type { DbEngine } from "@/lib/types";

export const useColumnDialogParams = createQuerySchema({
  add: z.coerce.boolean().optional(),
  edit: z.string().optional(),
  options: z.string().optional(),
});

export const WIDGETS: WidgetOption[] = widgets.map((x, i) => {
  const Icon = widgetIcons[x];
  if (i === 0) return { value: "", label: x, icon: Icon ? <Icon /> : null };
  return { value: x, label: x, icon: Icon ? <Icon /> : null };
});

interface ExpressionFieldProps {
  id: string;
  engine: DbEngine;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  warning?: string | null;
}

function ExpressionField({ id, engine, value, onChange, error, warning }: ExpressionFieldProps) {
  const isMongo = engine === "mongo";
  return (
    <div>
      <label className="label" htmlFor={id}>
        {isMongo ? "Nested path" : "SQL expression"}
      </label>
      {isMongo ? (
        <Input
          id={id}
          placeholder="e.g. account.id"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoFocus
        />
      ) : (
        <Textarea
          id={id}
          placeholder="e.g. CONCAT_WS(' ', first_name, last_name)"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="code"
          autoFocus
        />
      )}
      {error && (
        <p className="mt-1 text-[12px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      {!error && warning && (
        <p className="mt-1 text-[12px]" style={{ color: "var(--destructive)" }}>
          {warning}
        </p>
      )}
    </div>
  );
}

export interface NewColumnDraft {
  name: string;
  label: string;
  widget: string;
  hidden: boolean;
  hiddenInGrid: boolean;
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
}

interface AddColumnDialogProps {
  engine: DbEngine;
  connection: string;
  schema: string | undefined;
  table: string;
  existingNames: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (draft: NewColumnDraft) => void;
}

export function AddColumnDialog({
  engine,
  connection,
  schema,
  table,
  existingNames,
  open,
  onOpenChange,
  onAdd,
}: AddColumnDialogProps) {
  const isMongo = engine === "mongo";
  const id = useId();
  const empty: NewColumnDraft = {
    name: "",
    label: "",
    widget: "",
    hidden: false,
    hiddenInGrid: false,
    showOnCard: false,
    readonly: true,
    redacted: false,
  };
  const [draft, setDraft] = useState<NewColumnDraft>(empty);
  const [error, setError] = useState<string | null>(null);

  const trimmedName = draft.name.trim();
  const canAdd = trimmedName.length > 0 && !existingNames.includes(trimmedName);

  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(true)}>
        + Add {isMongo ? "column" : "computed column"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          onOpenChange(o);
          if (!o) {
            setDraft(empty);
            setError(null);
          }
        }}
        title={isMongo ? "Add column" : "Add computed column"}
        resizable
        width="min(90vw, 28rem)"
        height="min(50vh, 17rem)"
        minWidth={320}
        minHeight={160}
        footer={
          <Button
            size="sm"
            disabled={!canAdd}
            onClick={async () => {
              if (!isMongo) {
                const res = await validateComputedColumn({ connection, schema, table, expression: trimmedName });
                if (!res.ok) {
                  setError(res.error);
                  return;
                }
              }
              onAdd({ ...draft, name: trimmedName, label: draft.label.trim() });
              onOpenChange(false);
              setDraft(empty);
              setError(null);
            }}
          >
            Add
          </Button>
        }
      >
        <div className="space-y-3">
          <ExpressionField
            id={`${id}-expression`}
            engine={engine}
            value={draft.name}
            onChange={(v) => {
              setDraft((d) => ({ ...d, name: v }));
              setError(null);
            }}
            error={error}
          />
          <div className="flex gap-1">
            <Input
              placeholder="Label"
              value={draft.label}
              onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
            />
            <WidgetSelect
              items={WIDGETS}
              value={WIDGETS.find((w) => w.value === draft.widget) ?? WIDGETS[0]!}
              onChange={(w) => setDraft((d) => ({ ...d, widget: w.value }))}
              className="w-full"
            />
          </div>
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]"
            style={{ color: "var(--muted-foreground)" }}
          >
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={draft.hidden}
                onChange={(e) => setDraft((d) => ({ ...d, hidden: e.target.checked }))}
              />
              hidden
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={draft.hiddenInGrid}
                onChange={(e) => setDraft((d) => ({ ...d, hiddenInGrid: e.target.checked }))}
              />
              hidden in grid
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={draft.showOnCard}
                onChange={(e) => setDraft((d) => ({ ...d, showOnCard: e.target.checked }))}
              />
              show on card
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={draft.redacted}
                onChange={(e) => setDraft((d) => ({ ...d, redacted: e.target.checked }))}
              />
              redacted
            </label>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export interface EditableColumn {
  id: string;
  name: string;
}

interface EditColumnDialogProps {
  engine: DbEngine;
  connection: string;
  schema: string | undefined;
  table: string;
  column: EditableColumn | null;
  existingNames: string[];
  onOpenChange: (open: boolean) => void;
  onSave: (id: string, name: string) => void;
}

export function EditColumnDialog({
  engine,
  connection,
  schema,
  table,
  column,
  existingNames,
  onOpenChange,
  onSave,
}: EditColumnDialogProps) {
  const isMongo = engine === "mongo";
  const id = useId();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (column) {
      setDraft(column.name);
      setError(null);
    }
  }, [column?.id, column?.name]);

  const trimmed = draft.trim();
  const nameTaken = existingNames.some((n) => n !== column?.name && n === trimmed);

  return (
    <Dialog
      open={!!column}
      onOpenChange={(o) => !o && onOpenChange(false)}
      title={isMongo ? "Edit column" : "Edit computed column"}
      resizable
      width="min(90vw, 28rem)"
      height="min(40vh, 10rem)"
      minWidth={320}
      minHeight={100}
      footer={
        <Button
          size="sm"
          disabled={!trimmed || nameTaken}
          onClick={async () => {
            if (!column) return;
            if (trimmed !== column.name && !isMongo) {
              const res = await validateComputedColumn({ connection, schema, table, expression: trimmed });
              if (!res.ok) {
                setError(res.error);
                return;
              }
            }
            onSave(column.id, trimmed);
          }}
        >
          Save
        </Button>
      }
    >
      <ExpressionField
        id={`${id}-expression`}
        engine={engine}
        value={draft}
        onChange={(v) => {
          setDraft(v);
          setError(null);
        }}
        error={error}
        warning={nameTaken ? "Another column already uses this name." : null}
      />
    </Dialog>
  );
}
