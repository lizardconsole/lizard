"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/button";
import { Button as UiButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { WidgetSelect, WIDGETS } from "@/components/browse/widget-select";
import { ColumnOptionsDialog } from "@/components/browse/column-options-dialog";
import { useColumnPatch } from "@/components/browse/use-column-patch";
import { selectOptions } from "@/lib/introspect/heuristics";
import type { ColumnMeta, TableMeta } from "@/components/browse/use-table-meta";
import type { ColumnOptionEntry, ColumnOverride } from "@/lib/types";

interface ColumnSettingsDialogProps {
  meta: TableMeta;
  column: ColumnMeta;
  override: ColumnOverride | undefined;
  onClose(): void;
}

interface SettingsDraft {
  label: string;
  widget: string;
  hidden: boolean;
  hiddenInGrid: boolean;
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
  options: ColumnOptionEntry[];
}

type FlagKey = "hidden" | "hiddenInGrid" | "showOnCard" | "readonly" | "redacted";

interface FlagOption {
  key: FlagKey;
  label: string;
  title?: string;
}

const FLAGS: FlagOption[] = [
  { key: "hidden", label: "hidden", title: "Hidden everywhere — grid, kanban/gallery, and the record view/edit pages" },
  {
    key: "hiddenInGrid",
    label: "hidden in grid",
    title: "Hidden from the grid/kanban/gallery only — still shown on the record view/edit pages",
  },
  {
    key: "showOnCard",
    label: "show on card",
    title:
      "Shown as a field on this table's kanban/gallery cards. If no column has this set, cards fall back to the first 4 visible columns.",
  },
  { key: "readonly", label: "readonly" },
  { key: "redacted", label: "redacted" },
];

export function ColumnSettingsDialog({ meta, column, override, onClose }: ColumnSettingsDialogProps) {
  const labelId = useId();
  const formId = useId();
  const patchColumn = useColumnPatch(meta, override);
  const name = column.col.name;
  const isVirtual = override?.extra.virtual ?? false;
  const nativeOptions = selectOptions(meta.table, column.col);
  const [saving, setSaving] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [draft, setDraft] = useState<SettingsDraft>({
    label: override?.label ?? "",
    widget: override?.widget ?? "",
    hidden: override?.hidden ?? false,
    hiddenInGrid: override?.hiddenInGrid ?? false,
    showOnCard: override?.showOnCard ?? false,
    readonly: override?.readonly ?? false,
    redacted: override?.redacted ?? column.redacted,
    options: override?.options ?? [],
  });

  const isEnum = nativeOptions !== null || draft.widget === "select" || draft.options.length > 0;
  const optionCount = (nativeOptions ?? draft.options).length;
  const flags = FLAGS.filter((flag) => flag.key !== "readonly" || !isVirtual);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    try {
      await patchColumn(name, {
        label: draft.label.trim() || null,
        widget: draft.widget || null,
        hidden: draft.hidden,
        hiddenInGrid: draft.hiddenInGrid,
        showOnCard: draft.showOnCard,
        readonly: draft.readonly,
        redacted: draft.redacted,
        options: draft.options.length > 0 ? draft.options : null,
      });
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Dialog
        open={!optionsOpen}
        onOpenChange={(open) => !open && onClose()}
        title={
          <span className="flex items-center gap-2">
            <span className="code">{name}</span>
            <Badge variant="secondary">{column.col.dataType}</Badge>
          </span>
        }
        description={`Column settings for ${meta.table.schema ? `${meta.table.schema}.` : ""}${meta.table.name}`}
        width="min(90vw, 30rem)"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <UiButton type="submit" form={formId} size="sm" disabled={saving}>
              Save
            </UiButton>
          </>
        }
      >
        <form id={formId} className="space-y-4" onSubmit={save}>
          <div className="space-y-1.5">
            <Label htmlFor={labelId}>Label</Label>
            <Input
              id={labelId}
              autoFocus
              placeholder={column.label}
              value={draft.label}
              onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Widget</Label>
            <WidgetSelect
              items={WIDGETS}
              value={WIDGETS.find((w) => w.value === draft.widget) ?? WIDGETS[0]!}
              onChange={(w) => setDraft((d) => ({ ...d, widget: w.value }))}
              className="w-full"
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
            {flags.map((flag) => (
              <label key={flag.key} className="flex items-center gap-1" title={flag.title}>
                <input
                  type="checkbox"
                  checked={draft[flag.key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [flag.key]: e.target.checked }))}
                />
                {flag.label}
              </label>
            ))}
            {isEnum && (
              <button type="button" className="hoverable" style={{ color: "var(--primary)" }} onClick={() => setOptionsOpen(true)}>
                Options{optionCount ? ` (${optionCount})` : ""}…
              </button>
            )}
          </div>
        </form>
      </Dialog>

      <ColumnOptionsDialog
        column={optionsOpen ? { id: override?.id ?? name, name, nativeOptions, customOptions: draft.options } : null}
        connection={meta.connection}
        schema={meta.schema}
        table={meta.table.name}
        onOpenChange={(open) => !open && setOptionsOpen(false)}
        onChange={(options) => setDraft((d) => ({ ...d, options }))}
      />
    </>
  );
}
