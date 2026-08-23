"use client";

// Edit mode of the Columns tab. Header and facts come from column-facts.tsx,
// the same components the view mode renders — only the controls are added.
import { Fragment, useEffect, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { X } from "lucide-react";
import { resolveColumnOverrides } from "@/lib/introspect/overrides";
import { selectOptions, optionValue, optionLabel } from "@/lib/introspect/heuristics";
import { saveOverride, deleteColumnOverride, validateComputedColumn } from "@/components/browse/save-override";
import { Button } from "@/components/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog } from "@/components/dialog";
import { dataApiUrl } from "@/components/browse/data-api";
import { WidgetSelect, type WidgetOption } from "@/components/browse/widget-select";
import { ColumnHeader, ColumnFacts } from "../column-facts";
import type { TableMeta } from "@/components/browse/use-table-meta";
import type { ColumnOverride, ColumnOptionEntry, DbEngine } from "@/lib/types";
import { widgets, widgetIcons } from "@/lib/data/widgets";
import { WidgetsHelpDialog } from "@/components/browse/widgets-help-dialog";
import { useFilterQuery, matchesFilter } from "../../filter-input";
import { CardList, NoMatch, SortableCard, SortableCards } from "../../card-list";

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
// value set, so only its labels can change here — a bare string entry
// (ColumnOptionEntry) carries no label, {name, label} does.
interface OptionsEditorProps {
  options: ColumnOptionEntry[];
  editable: boolean;
  onChange: (options: ColumnOptionEntry[]) => void;
  // Loads the column's actual distinct values instead of typing each by hand.
  onAutoFill?: () => Promise<string[]>;
}

function OptionsEditor({ options, editable, onChange, onAutoFill }: OptionsEditorProps) {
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
        // One shared grid, so values stay aligned across rows. The delete
        // column only exists when the rows actually carry a delete button —
        // a third track with no cell to fill it wraps every row halfway.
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

// A draft entry for a not-yet-saved virtual/nested column — the same shape
// AddColumnDialog collects and columnsInit() below produces for a real one,
// minus the parts (nativeOptions, order) only the parent can supply.
interface NewColumnDraft {
  name: string;
  label: string;
  widget: string;
  hidden: boolean;
  hiddenInGrid: boolean;
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
}

// A computed column's SQL expression: the textarea plus a Test button that
// round-trips to validate-computed-column and shows the database's own
// verdict inline. testResult is local and re-derived from `value` alone (via
// the effect below), not lifted to the caller — nothing outside this
// component needs to know whether the last test passed.
function Expression({
  value,
  onChange,
  connection,
  schema,
  table,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  connection: string;
  schema?: string;
  table: string;
  placeholder?: string;
}) {
  const [testResult, setTestResult] = useState<{ ok: boolean; error?: string } | null>(null);

  // Covers both this component's own onChange AND an external reset (e.g.
  // the parent clearing the draft on dialog close) — either way, a stale
  // result for text that's no longer there is worse than no result at all.
  useEffect(() => {
    setTestResult(null);
  }, [value]);

  const trimmed = value.trim();

  return (
    <>
      <Textarea placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="code" autoFocus />
      <div className="mt-1.5 flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!trimmed}
          onClick={async () => {
            const res = await validateComputedColumn({ connection, schema, table, expression: trimmed });
            setTestResult(res.ok ? { ok: true } : { ok: false, error: res.error });
          }}
        >
          Test
        </Button>
        {testResult && (
          <span
            className="text-[12px]"
            style={{ color: testResult.ok ? "var(--success, green)" : "var(--destructive)" }}
          >
            {testResult.ok ? "Valid" : testResult.error}
          </span>
        )}
      </div>
    </>
  );
}

// Adds a column that isn't a real one: a promoted Mongo nested sub-document
// path (e.g. "account.id") or, for postgres/mysql, a computed SQL expression
// (e.g. CONCAT_WS(' ', first_name, last_name)), tested against the real
// table before it can be added — see validate-computed-column and
// lib/data/column-sql.ts, which render this same `name` string as the
// column's SELECT/WHERE/ORDER BY expression. Either way it's saved as a
// plain ColumnOverride whose `column` is that definition string and whose
// `label` is the friendly display name — see useTableMeta.tsx's
// `buildTableMeta` for the promotion this triggers. Collects the same fields
// as an existing column's card (below), all at once, rather than a bare
// name+label followed by a second editing pass.
function AddColumnDialog({
  engine,
  connection,
  schema,
  table,
  existingNames,
  onAdd,
}: {
  engine: DbEngine;
  connection: string;
  schema?: string;
  table: string;
  existingNames: string[];
  onAdd: (draft: NewColumnDraft) => void;
}) {
  const isMongo = engine === "mongo";
  // readonly is fixed true, not a toggle — this column's value comes from
  // its definition above, not direct edits, and the row editor would
  // silently discard an edit to it anyway (writableColumns in crud.ts gates
  // on isGenerated, not this override's readonly field).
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
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<NewColumnDraft>(empty);

  const trimmedName = draft.name.trim();
  const canAdd = trimmedName.length > 0 && !existingNames.includes(trimmedName);

  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
        + Add {isMongo ? "column" : "computed column"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setDraft(empty);
        }}
        title={isMongo ? "Add column" : "Add computed column"}
        resizable
        width="min(90vw, 28rem)"
        minWidth={320}
        footer={
          <Button
            size="sm"
            disabled={!canAdd}
            onClick={() => {
              onAdd({ ...draft, name: trimmedName, label: draft.label.trim() });
              setOpen(false);
              setDraft(empty);
            }}
          >
            Add
          </Button>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">{isMongo ? "Nested path" : "SQL expression"}</label>
            {isMongo ? (
              <Input
                placeholder="e.g. account.id"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                autoFocus
              />
            ) : (
              <Expression
                value={draft.name}
                onChange={(name) => setDraft((d) => ({ ...d, name }))}
                connection={connection}
                schema={schema}
                table={table}
                placeholder="e.g. CONCAT_WS(' ', first_name, last_name)"
              />
            )}
          </div>
          <div className="flex gap-1">
            <Input
              placeholder="Label"
              value={draft.label}
              onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
            />
            <WidgetSelect
              items={WIDGETS}
              value={WIDGETS.find((w) => w.value === draft.widget) ?? WIDGETS[0]}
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

interface ColumnOverridesEditorProps {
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
}

export function ColumnOverridesEditor({
  meta,
  columnOverrides,
  scope,
  saveSchema,
  onSaved,
  onDone,
}: ColumnOverridesEditorProps) {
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
      // fixed by the DB schema — value set can't be added to/removed here,
      // only labeled (see customOptions/OptionsEditor's editable prop)
      nativeOptions: selectOptions(meta.table, cm.col),
      // the full custom value set when nativeOptions is null, else just the
      // (possibly empty) subset of native values that have a custom label
      customOptions: findOv(cm.col.name)?.options ?? [],
      virtual: findOv(cm.col.name)?.extra.virtual ?? false,
      order: i,
    }));

  const [cols, setCols] = useState(columnsInit);
  const [optionsDialogFor, setOptionsDialogFor] = useState<string | null>(null);
  const [colFilter, setColFilter] = useFilterQuery();
  // Virtual/nested columns (see AddColumnDialog) removed in this draft, kept
  // until Save so Cancel still discards them like everything else here.
  // Ordinary columns can't be deleted — see deleteColumnOverride's doc
  // comment for why a promoted column's override row is different.
  const [pendingDeletes, setPendingDeletes] = useState<string[]>([]);
  // What's saved, to diff the draft against in save().
  const initial = useRef(cols);

  useEffect(() => {
    const next = columnsInit();
    setCols(next);
    initial.current = next;
    setPendingDeletes([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, meta, columnOverrides]);

  // Pointer drags start after a few pixels so a click on the card's own inputs
  // isn't swallowed; the keyboard sensor makes the handle work without a mouse.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setCols((s) => {
      // Indices in the full list, not the filtered view: dropping A onto B means
      // "A now comes before B" even when hidden columns sit between them.
      const from = s.findIndex((c) => c.name === active.id);
      const to = s.findIndex((c) => c.name === over.id);
      if (from < 0 || to < 0) return s;
      return arrayMove(s, from, to).map((c, idx) => ({ ...c, order: idx }));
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
        options: c.customOptions.length ? c.customOptions : null,
        extra: { virtual: c.virtual },
      });
    }
    for (const column of pendingDeletes) {
      await deleteColumnOverride({
        connectionId: meta.connectionId,
        schema: saveSchema,
        table: meta.table.name,
        column,
      });
    }
    initial.current = cols;
    setPendingDeletes([]);
    onSaved();
  }

  const dialogCol = cols.find((c) => c.name === optionsDialogFor) ?? null;

  // Same predicate and fields as the view mode, so a query carried in from
  // `?q=` matches the same columns here.
  // Looked up by name, not by index: dragging reorders `cols` while
  // `meta.columns` stays in saved order, so an index would read another
  // column's type and comment.
  const visible = cols
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => {
      const col = meta.columns.find((x) => x.col.name === c.name)?.col;
      return matchesFilter(colFilter, c.name, c.label, col?.dataType, col?.comment);
    });

  return (
    <>
      <div className="mb-6">
        <CardList
          count={cols.length}
          noun="columns"
          search={colFilter}
          onSearch={setColFilter}
          toolbar={
            <div className="flex items-center gap-2">
              <AddColumnDialog
                engine={meta.engine}
                connection={meta.connection}
                schema={meta.schema}
                table={meta.table.name}
                existingNames={cols.map((c) => c.name)}
                onAdd={(draft) =>
                  setCols((s) => [
                    ...s,
                    { ...draft, nativeOptions: null, customOptions: [], virtual: true, order: s.length },
                  ])
                }
              />
              <WidgetsHelpDialog />
            </div>
          }
          empty={visible.length === 0 ? <NoMatch noun="columns" query={colFilter} /> : null}
        >
          <SortableCards items={visible.map(({ c }) => c.name)} sensors={sensors} onDragEnd={onDragEnd}>
            {visible.map(({ c, i }) => {
              const options = c.nativeOptions ?? c.customOptions;
              const isEnum = c.nativeOptions !== null || c.widget === "select" || c.customOptions.length > 0;
              const nativeMeta = meta.columns.find((x) => x.col.name === c.name);
              const nativeCol = nativeMeta?.col;
              const isUnique = meta.table.uniqueConstraints.some((uc) => uc.includes(c.name));

              // A virtual/promoted column (see AddColumnDialog and
              // ColumnOverrideExtra) gets a Delete button — unlike an
              // ordinary column, its override row *is* the thing that makes
              // it a column at all, so removing it has to delete the row,
              // not just reset its fields (see deleteColumnOverride's doc
              // comment).
              const deleteAction = c.virtual && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  title="Remove this column"
                  onClick={() => {
                    setCols((s) => s.filter((x) => x.name !== c.name));
                    setPendingDeletes((s) => [...s, c.name]);
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              );

              // Promotion (useTableMeta.tsx's buildTableMeta) folds a
              // *sampled* virtual column into meta.table.columns with a real
              // ColumnInfo, so nativeCol exists — and the usual header/facts
              // apply — for those too. Only a virtual column with no sampled
              // data yet has nothing to build that from.
              function renderHeader(handle: React.ReactNode) {
                return nativeCol ? (
                  <div title={nativeCol.comment ?? undefined}>
                    <ColumnHeader
                      col={nativeCol}
                      isPk={meta.table.primaryKey.includes(c.name)}
                      label={c.label}
                      actions={
                        deleteAction ? (
                          <div className="flex items-center gap-1">
                            {deleteAction}
                            {handle}
                          </div>
                        ) : (
                          handle
                        )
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
                    {c.virtual && (
                      <span
                        className="tag mt-1.5"
                        style={{ color: "var(--foreground)" }}
                        title={meta.engine === "mongo" ? "Nested Mongo path" : "SQL expression"}
                      >
                        {meta.engine === "mongo" ? "virtual" : "computed"}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="code font-medium truncate" style={{ fontSize: 12.5 }} title={c.name}>
                        {c.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="tag" style={{ color: "var(--foreground)" }} title="Nested Mongo path">
                        virtual
                      </span>
                      {deleteAction}
                      {handle}
                    </div>
                  </div>
                );
              }

              return (
                <SortableCard key={c.name} id={c.name}>
                  {(handle) => (
                    <>
                      {renderHeader(handle)}
                      <div className="flex gap-1">
                        <Input
                          placeholder="Label"
                          value={c.label}
                          onChange={(e) =>
                            setCols((s) => s.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))
                          }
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
                        {!c.virtual && (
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
                        )}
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
                    </>
                  )}
                </SortableCard>
              );
            })}
          </SortableCards>
        </CardList>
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
            // Native: every native value, with any saved label overlaid —
            // customOptions only ever holds the labeled subset in that case.
            // Custom: the full value list as saved.
            options={
              dialogCol.nativeOptions
                ? dialogCol.nativeOptions.map(
                    (v) => dialogCol.customOptions.find((o) => optionValue(o) === v) ?? v,
                  )
                : dialogCol.customOptions
            }
            editable={dialogCol.nativeOptions === null}
            onChange={(options) =>
              setCols((s) =>
                s.map((x) =>
                  x.name === dialogCol.name
                    ? { ...x, customOptions: x.nativeOptions ? options.filter((o) => optionLabel(o)) : options }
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
