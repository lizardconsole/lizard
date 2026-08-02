"use client";

// Edit mode of the Columns tab. Header and facts come from column-facts.tsx,
// the same components the view mode renders — only the controls are added.
import { Fragment, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { resolveColumnOverrides } from "@/lib/introspect/overrides";
import { selectOptions } from "@/lib/introspect/heuristics";
import { saveOverride } from "../../save-override";
import { Button } from "@/components/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/dialog";
import { dataApiUrl } from "@/components/browse/data-api";
import { WidgetSelect, type WidgetOption } from "@/components/browse/widget-select";
import { ColumnHeader, ColumnFacts } from "../column-facts";
import type { TableMeta } from "@/components/browse/useTableMeta";
import type { ColumnOverride } from "@/lib/types";
import { widgets, widgetIcons } from "@/lib/data/widgets";
import { WidgetsHelpDialog } from "@/components/browse/widgets-help-dialog";

// Generous vs. the 20-value default the same endpoint uses for
// autocomplete-as-you-type — this is a deliberate "get me everything you
// reasonably can" bulk load, capped server-side (see columnSuggestions in
// app/api/data/crud.ts) regardless of what's requested here.
const AUTO_FILL_LIMIT = 500;

const WIDGETS: WidgetOption[] = widgets.map((x, i) => {
  const Icon = widgetIcons[x];
  if (i === 0) {
    return { value: "", label: x, icon: Icon ? <Icon /> : null };
  }
  return { value: x, label: x, icon: Icon ? <Icon /> : null };
});

// A column's allowed values, each with an optional display label ("m" → "Male").
// `editable` is false for a native enum/check-IN constraint: the DB owns that
// value set, so only its labels can change here.
function OptionsEditor({
  options,
  optionLabels,
  editable,
  onChange,
  onAutoFill,
}: {
  options: string[];
  optionLabels: Record<string, string>;
  editable: boolean;
  onChange: (options: string[], optionLabels: Record<string, string>) => void;
  // Loads the column's actual distinct values instead of typing each by hand.
  onAutoFill?: () => Promise<string[]>;
}) {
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
              onChange([...options, ...values.filter((v) => !options.includes(v))], optionLabels),
            )
          }
        >
          ⟳ Auto-fill from data
        </Button>
      )}
      {options.length > 0 && (
        // One shared grid, so values stay aligned across rows.
        <div className="grid grid-cols-[max-content_1fr_auto] items-center gap-x-2 gap-y-1.5">
          {options.map((o) => (
            <Fragment key={o}>
              <span className="code text-[12px] truncate max-w-52" title={o}>
                {o}
              </span>
              <Input
                placeholder="label"
                value={optionLabels[o] ?? ""}
                onChange={(e) => {
                  const next = { ...optionLabels };
                  if (e.target.value) next[o] = e.target.value;
                  else delete next[o];
                  onChange(options, next);
                }}
              />
              {editable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    const nextLabels = { ...optionLabels };
                    delete nextLabels[o];
                    onChange(
                      options.filter((x) => x !== o),
                      nextLabels,
                    );
                  }}
                >
                  <X />
                </Button>
              )}
            </Fragment>
          ))}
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
              if (!options.includes(draft.trim())) onChange([...options, draft.trim()], optionLabels);
              setDraft("");
            }
          }}
        />
      )}
    </div>
  );
}

export function ColumnOverridesEditor({
  meta,
  columnOverrides,
  scope,
  saveSchema,
  onSaved,
  onDone,
}: {
  meta: TableMeta;
  columnOverrides: ColumnOverride[];
  // Resync trigger only. NOT the pattern text: that changes on every keystroke,
  // and resyncing off it would wipe what the user just typed.
  scope: "schema" | "pattern";
  // NOT meta.resolvedSchema: in pattern scope the schema being viewed differs
  // from the pattern the overrides are stored under.
  saveSchema: string;
  onSaved: () => void;
  // Leave edit mode — after a save, or on cancel, discarding the draft.
  onDone: () => void;
}) {
  const colOv = resolveColumnOverrides(columnOverrides, meta.connectionId, saveSchema, meta.table.name);
  const findOv = (name: string) => colOv.find((o) => o.column === name);

  const columnsInit = () =>
    meta.columns.map((cm, i) => ({
      name: cm.col.name,
      label: findOv(cm.col.name)?.label ?? "",
      widget: findOv(cm.col.name)?.widget ?? "",
      hidden: findOv(cm.col.name)?.hidden ?? false,
      hiddenInGrid: findOv(cm.col.name)?.hiddenInGrid ?? false,
      showOnCard: findOv(cm.col.name)?.showOnCard ?? false,
      readonly: findOv(cm.col.name)?.readonly ?? false,
      redacted: findOv(cm.col.name)?.redacted ?? cm.redacted,
      // fixed by the DB schema — value set can't be added to/removed here
      nativeOptions: selectOptions(meta.table, cm.col),
      // only meaningful (and only ever saved) when nativeOptions is null
      customOptions: findOv(cm.col.name)?.options ?? [],
      optionLabels: findOv(cm.col.name)?.optionLabels ?? {},
      order: i,
    }));

  const [cols, setCols] = useState(columnsInit);
  const [optionsDialogFor, setOptionsDialogFor] = useState<string | null>(null);
  const [colFilter, setColFilter] = useState("");
  // What's saved, to diff the draft against in save().
  const initial = useRef(cols);

  useEffect(() => {
    const next = columnsInit();
    setCols(next);
    initial.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  function move(i: number, dir: -1 | 1) {
    setCols((s) => {
      const next = [...s];
      const j = i + dir;
      if (j < 0 || j >= next.length) return s;
      [next[i], next[j]] = [next[j], next[i]];
      return next.map((c, idx) => ({ ...c, order: idx }));
    });
  }

  async function save() {
    // Only what changed: posting every column meant one request each, and an
    // override row minted for every untouched column.
    const changed = cols.filter((c) => {
      const before = initial.current.find((x) => x.name === c.name);
      return !before || JSON.stringify(before) !== JSON.stringify(c);
    });
    for (const c of changed) {
      await saveOverride({
        kind: "column",
        connectionId: meta.connectionId,
        schema: saveSchema,
        table: meta.table.name,
        column: c.name,
        label: c.label || null,
        widget: c.widget || null,
        hidden: c.hidden,
        hiddenInGrid: c.hiddenInGrid,
        showOnCard: c.showOnCard,
        readonly: c.readonly,
        redacted: c.redacted,
        sortOrder: c.order,
        help: null,
        options: c.nativeOptions ? null : c.customOptions.length ? c.customOptions : null,
        optionLabels: Object.keys(c.optionLabels).length ? c.optionLabels : null,
      });
    }
    initial.current = cols;
    onSaved();
  }

  const dialogCol = cols.find((c) => c.name === optionsDialogFor) ?? null;

  return (
    <>
      <div className="flex items-center justify-between mb-3">
        <Input
          placeholder="Filter columns…"
          value={colFilter}
          onChange={(e) => setColFilter(e.target.value)}
          className="max-w-56"
        />
        <WidgetsHelpDialog />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-2 mb-6">
        {cols
          .map((c, i) => ({ c, i }))
          .filter(
            ({ c }) =>
              !colFilter ||
              c.name.toLowerCase().includes(colFilter.toLowerCase()) ||
              c.label.toLowerCase().includes(colFilter.toLowerCase()),
          )
          .map(({ c, i }) => {
            const options = c.nativeOptions ?? c.customOptions;
            const isEnum = c.nativeOptions !== null || c.widget === "select" || c.customOptions.length > 0;
            const nativeMeta = meta.columns.find((x) => x.col.name === c.name);
            const nativeCol = nativeMeta?.col;
            const isUnique = meta.table.uniqueConstraints.some((uc) => uc.includes(c.name));
            return (
              <Card key={c.name} size="sm" className="px-3 py-2.5 gap-2">
                {nativeCol && (
                  <div title={nativeCol.comment ?? undefined}>
                    <ColumnHeader
                      col={nativeCol}
                      isPk={meta.table.primaryKey.includes(c.name)}
                      label={c.label}
                      actions={
                        <>
                          <Button variant="secondary" size="icon-sm" onClick={() => move(i, -1)}>
                            ↑
                          </Button>
                          <Button variant="secondary" size="icon-sm" onClick={() => move(i, 1)}>
                            ↓
                          </Button>
                        </>
                      }
                    />
                    <div className="mt-1.5">
                      <ColumnFacts
                        col={nativeCol}
                        isUnique={isUnique}
                        reference={nativeMeta?.ref}
                        showComment={false}
                      />
                    </div>
                  </div>
                )}
                <div className="flex gap-1">
                  <Input
                    placeholder="Label"
                    value={c.label}
                    onChange={(e) => setCols((s) => s.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  />
                  <WidgetSelect
                    items={WIDGETS}
                    value={WIDGETS.find((w) => w.value === c.widget) ?? WIDGETS[0]}
                    onChange={(w) => setCols((s) => s.map((x, j) => (j === i ? { ...x, widget: w.value } : x)))}
                    className="w-full"
                  />
                </div>
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  <label
                    className="flex items-center gap-1"
                    title="Hidden everywhere — grid, kanban/gallery, and the record view/edit pages"
                  >
                    <input
                      type="checkbox"
                      checked={c.hidden}
                      onChange={(e) =>
                        setCols((s) => s.map((x, j) => (j === i ? { ...x, hidden: e.target.checked } : x)))
                      }
                    />
                    hidden
                  </label>
                  <label
                    className="flex items-center gap-1"
                    title="Hidden from the grid/kanban/gallery only — still shown on the record view/edit pages"
                  >
                    <input
                      type="checkbox"
                      checked={c.hiddenInGrid}
                      onChange={(e) =>
                        setCols((s) => s.map((x, j) => (j === i ? { ...x, hiddenInGrid: e.target.checked } : x)))
                      }
                    />
                    hidden in grid
                  </label>
                  <label
                    className="flex items-center gap-1"
                    title="Shown as a field on this table's kanban/gallery cards. If no column has this set, cards fall back to the first 4 visible columns."
                  >
                    <input
                      type="checkbox"
                      checked={c.showOnCard}
                      onChange={(e) =>
                        setCols((s) => s.map((x, j) => (j === i ? { ...x, showOnCard: e.target.checked } : x)))
                      }
                    />
                    show on card
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={c.readonly}
                      onChange={(e) =>
                        setCols((s) => s.map((x, j) => (j === i ? { ...x, readonly: e.target.checked } : x)))
                      }
                    />
                    readonly
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={c.redacted}
                      onChange={(e) =>
                        setCols((s) => s.map((x, j) => (j === i ? { ...x, redacted: e.target.checked } : x)))
                      }
                    />
                    redacted
                  </label>
                  {isEnum && (
                    <button
                      type="button"
                      className="hoverable"
                      style={{ color: "var(--primary)" }}
                      onClick={() => setOptionsDialogFor(c.name)}
                    >
                      Options{options.length ? ` (${options.length})` : ""}…
                    </button>
                  )}
                </div>
              </Card>
            );
          })}
      </div>

      {/* Both exits live together, at the end of the thing being edited. The
          layout hides its own view/edit toggle while a draft tab is open, so
          "leave without saving" has exactly one button and it says so. */}
      <div className="flex items-center gap-2">
        <Button
          onClick={async () => {
            await save();
            onDone();
          }}
        >
          Save columns
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>

      <Dialog
        open={!!dialogCol}
        onOpenChange={(o) => !o && setOptionsDialogFor(null)}
        title={dialogCol ? `${dialogCol.name} — options & labels` : undefined}
        resizable
        width="min(90vw, 32rem)"
        height="min(70vh, 28rem)"
        minWidth={320}
        minHeight={220}
        footer={
          <Button size="sm" onClick={() => setOptionsDialogFor(null)}>
            Done
          </Button>
        }
      >
        {dialogCol && (
          <OptionsEditor
            options={dialogCol.nativeOptions ?? dialogCol.customOptions}
            optionLabels={dialogCol.optionLabels}
            editable={dialogCol.nativeOptions === null}
            onChange={(options, optionLabels) =>
              setCols((s) =>
                s.map((x) =>
                  x.name === dialogCol.name
                    ? { ...x, customOptions: x.nativeOptions ? x.customOptions : options, optionLabels }
                    : x,
                ),
              )
            }
            onAutoFill={
              dialogCol.nativeOptions === null
                ? async () => {
                    const res = await fetch(
                      dataApiUrl({
                        connection: meta.connection,
                        table: meta.table.name,
                        path: "suggest",
                        schema: meta.schema,
                        params: { column: dialogCol.name, limit: String(AUTO_FILL_LIMIT) },
                      }),
                    );
                    if (!res.ok) return [];
                    return res.json();
                  }
                : undefined
            }
          />
        )}
      </Dialog>
    </>
  );
}
