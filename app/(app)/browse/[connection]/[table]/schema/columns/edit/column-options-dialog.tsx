"use client";

import { Fragment, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/dialog";
import { dataApiUrl } from "@/components/browse/data-api";
import { optionLabel, optionValue } from "@/lib/introspect/heuristics";
import type { ColumnOptionEntry } from "@/lib/types";

const AUTO_FILL_LIMIT = 500;

interface OptionsEditorProps {
  options: ColumnOptionEntry[];
  editable: boolean;
  onChange: (options: ColumnOptionEntry[]) => void;
  onAutoFill?: (() => Promise<string[]>) | undefined;
}

export function OptionsEditor({ options, editable, onChange, onAutoFill }: OptionsEditorProps) {
  const [draft, setDraft] = useState("");
  return (
    <div className="space-y-2">
      {editable && onAutoFill && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            onAutoFill().then((values) =>
              onChange([...options, ...values.filter((v) => !options.some((o) => optionValue(o) === v))]),
            )
          }
        >
          ⟳ Auto-fill from data
        </Button>
      )}
      {options.length > 0 && (
        <div
          className={`grid items-center gap-x-2 gap-y-1.5 ${
            editable ? "grid-cols-[max-content_1fr_auto]" : "grid-cols-[max-content_1fr]"
          }`}
        >
          {options.map((o) => {
            const value = optionValue(o);
            return (
              <Fragment key={value}>
                <span className="code text-[12px] truncate max-w-52" title={value}>
                  {value}
                </span>
                <Input
                  placeholder="label"
                  value={optionLabel(o) ?? ""}
                  onChange={(e) => {
                    const next: ColumnOptionEntry = e.target.value ? { name: value, label: e.target.value } : value;
                    onChange(options.map((x) => (optionValue(x) === value ? next : x)));
                  }}
                />
                {editable && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => onChange(options.filter((x) => optionValue(x) !== value))}
                  >
                    <X />
                  </Button>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
      {editable && (
        <Input
          placeholder="add option value, Enter"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) {
              e.preventDefault();
              if (!options.some((o) => optionValue(o) === draft.trim())) onChange([...options, draft.trim()]);
              setDraft("");
            }
          }}
        />
      )}
    </div>
  );
}

export interface OptionsColumn {
  id: string;
  name: string;
  nativeOptions: ColumnOptionEntry[] | null;
  customOptions: ColumnOptionEntry[];
}

interface ColumnOptionsDialogProps {
  column: OptionsColumn | null;
  connection: string;
  schema: string | undefined;
  table: string;
  onOpenChange: (open: boolean) => void;
  onChange: (options: ColumnOptionEntry[]) => void;
}

export function ColumnOptionsDialog({
  column,
  connection,
  schema,
  table,
  onOpenChange,
  onChange,
}: ColumnOptionsDialogProps) {
  if (!column) return null;

  return (
    <Dialog
      open={!!column}
      onOpenChange={(o) => !o && onOpenChange(false)}
      title={`${column.name} — options & labels`}
      resizable
      width="min(90vw, 32rem)"
      height="min(70vh, 24rem)"
      minWidth={320}
      minHeight={160}
      footer={
        <Button size="sm" onClick={() => onOpenChange(false)}>
          Done
        </Button>
      }
    >
      <OptionsEditor
        options={
          column.nativeOptions
            ? column.nativeOptions.map((v) => column.customOptions.find((o) => optionValue(o) === v) ?? v)
            : column.customOptions
        }
        editable={column.nativeOptions === null}
        onChange={(options) =>
          onChange(column.nativeOptions ? options.filter((o) => optionLabel(o)) : options)
        }
        onAutoFill={
          column.nativeOptions === null
            ? async () => {
                const res = await fetch(
                  dataApiUrl({
                    connection,
                    table,
                    path: "suggest",
                    schema,
                    params: { column: column.name, limit: String(AUTO_FILL_LIMIT) },
                  }),
                );
                if (!res.ok) return [];
                return res.json();
              }
            : undefined
        }
      />
    </Dialog>
  );
}
