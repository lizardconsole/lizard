"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Pencil, X } from "lucide-react";
import { resolveColumnOverrides } from "@/lib/introspect/overrides";
import { selectOptions, optionValue, optionLabel } from "@/lib/introspect/heuristics";
import { saveOverride, deleteColumnOverride } from "@/components/browse/save-override";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/dialog";
import { dataApiUrl } from "@/components/browse/data-api";
import { WidgetSelect } from "@/components/browse/widget-select";
import { ColumnHeader, ColumnFacts } from "../column-facts";
import type { TableMeta } from "@/components/browse/use-table-meta";
import type { ColumnOverride, ColumnOptionEntry } from "@/lib/types";
import { WidgetsHelpDialog } from "@/components/browse/widgets-help-dialog";
import { v7 } from "@/lib/uuid";
import { useFilterQuery, matchesFilter } from "../../filter-input";
import { CardList, NoMatch, SortableCard, SortableCards } from "../../card-list";
import { AddColumnDialog, EditColumnDialog, useColumnDialogParams, WIDGETS } from "./add-edit-column-dialog";

const AUTO_FILL_LIMIT = 500;

interface OptionsEditorProps {
  options: ColumnOptionEntry[];
  editable: boolean;
  onChange: (options: ColumnOptionEntry[]) => void;
  onAutoFill?: (() => Promise<string[]>) | undefined;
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

interface ColumnOverridesEditorProps {
  meta: TableMeta;
  columnOverrides: ColumnOverride[];
  scope: "schema" | "pattern";
  saveSchema: string;
  onSaved: () => void;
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
    meta.columns.map((cm, i) => {
      const ov = findOv(cm.col.name);
      return {
        id: ov?.id ?? v7(),
        persisted: !!ov,
        name: cm.col.name,
        label: ov?.label ?? "",
        widget: ov?.widget ?? "",
        hidden: ov?.hidden ?? false,
        hiddenInGrid: ov?.hiddenInGrid ?? false,
        showOnCard: ov?.showOnCard ?? false,
        readonly: ov?.readonly ?? false,
        redacted: ov?.redacted ?? cm.redacted,
        nativeOptions: selectOptions(meta.table, cm.col),
        customOptions: ov?.options ?? [],
        virtual: ov?.extra.virtual ?? false,
        order: i,
      };
    });

  const [cols, setCols] = useState(columnsInit);
  const [optionsDialogFor, setOptionsDialogFor] = useState<string | null>(null);
  const [{ "add-col": addingOpen, "edit-col": editCol }, setDialogParam] = useColumnDialogParams();
  const renameDialogFor = editCol || null;
  const [colFilter, setColFilter] = useFilterQuery();
  const [pendingDeletes, setPendingDeletes] = useState<string[]>([]);
  const initial = useRef(cols);

  useEffect(() => {
    const next = columnsInit();
    setCols(next);
    initial.current = next;
    setPendingDeletes([]);
    if (addingOpen || editCol) setDialogParam({ "add-col": false, "edit-col": "" });
  }, [scope, meta, columnOverrides]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setCols((s) => {
      const from = s.findIndex((c) => c.id === active.id);
      const to = s.findIndex((c) => c.id === over.id);
      if (from < 0 || to < 0) return s;
      return arrayMove(s, from, to).map((c, idx) => ({ ...c, order: idx }));
    });
  }

  async function save() {
    const changed = cols.filter((c) => {
      const before = initial.current.find((x) => x.id === c.id);
      return !before || JSON.stringify(before) !== JSON.stringify(c);
    });
    for (const c of changed) {
      await saveOverride({
        kind: "column",
        id: c.id,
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
    if (pendingDeletes.length > 0) {
      await deleteColumnOverride({ ids: pendingDeletes });
    }
    const changedIds = new Set(changed.map((c) => c.id));
    initial.current = cols.map((c) => (changedIds.has(c.id) ? { ...c, persisted: true } : c));
    setPendingDeletes([]);
    onSaved();
  }

  const dialogCol = cols.find((c) => c.id === optionsDialogFor) ?? null;
  const renameCol = cols.find((c) => c.id === renameDialogFor) ?? null;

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
                open={addingOpen}
                onOpenChange={(o) => setDialogParam({ "add-col": o })}
                onAdd={(draft) =>
                  setCols((s) => [
                    ...s,
                    {
                      ...draft,
                      id: v7(),
                      persisted: false,
                      nativeOptions: null,
                      customOptions: [],
                      virtual: true,
                      order: s.length,
                    },
                  ])
                }
              />
              <WidgetsHelpDialog />
            </div>
          }
          empty={visible.length === 0 ? <NoMatch noun="columns" query={colFilter} /> : null}
        >
          <SortableCards items={visible.map(({ c }) => c.id)} sensors={sensors} onDragEnd={onDragEnd}>
            {visible.map(({ c, i }) => {
              const options = c.nativeOptions ?? c.customOptions;
              const isEnum = c.nativeOptions !== null || c.widget === "select" || c.customOptions.length > 0;
              const nativeMeta = meta.columns.find((x) => x.col.name === c.name);
              const nativeCol = nativeMeta?.col;
              const isUnique = meta.table.uniqueConstraints.some((uc) => uc.includes(c.name));

              const deleteAction = c.virtual && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  title="Remove this column"
                  onClick={() => {
                    setCols((s) => s.filter((x) => x.id !== c.id));
                    if (c.persisted) setPendingDeletes((s) => [...s, c.id]);
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              );

              const editAction = c.virtual && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  title={meta.engine === "mongo" ? "Edit nested path" : "Edit SQL expression"}
                  onClick={() => setDialogParam({ "edit-col": c.id })}
                >
                  <Pencil className="size-3.5" />
                </Button>
              );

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
                            {editAction}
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
                      {editAction}
                      {deleteAction}
                      {handle}
                    </div>
                  </div>
                );
              }

              return (
                <SortableCard key={c.id} id={c.id}>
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
                          value={WIDGETS.find((w) => w.value === c.widget) ?? WIDGETS[0]!}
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

      <div className="flex items-center justify-end gap-2">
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
            options={
              dialogCol.nativeOptions
                ? dialogCol.nativeOptions.map((v) => dialogCol.customOptions.find((o) => optionValue(o) === v) ?? v)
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

      <EditColumnDialog
        engine={meta.engine}
        connection={meta.connection}
        schema={meta.schema}
        table={meta.table.name}
        column={renameCol ? { id: renameCol.id, name: renameCol.name } : null}
        existingNames={cols.map((c) => c.name)}
        onOpenChange={(o) => !o && setDialogParam({ "edit-col": "" })}
        onSave={(id, name) => {
          setCols((s) => s.map((x) => (x.id === id ? { ...x, name } : x)));
          setDialogParam({ "edit-col": "" });
        }}
      />
    </>
  );
}
