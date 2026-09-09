"use client";

// Data grid built on @tanstack/react-table + shadcn's Table primitives,
// following shadcn's own data-table doc pattern (Table > TableHeader/
// TableBody, flexRender per header/cell). table-layout:fixed + an explicit
// width on every th/td (driven by TanStack column sizing held in React
// state) keeps header/body aligned and drives live column-resize. Sorting
// stays server-side: header clicks call back to the parent to refetch.
import { memo, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import type { FkLabels } from "@/lib/types";
import { RefetchBar } from "./refetch-bar";
import { fkLabelFor } from "@/lib/data/fk-labels";
import {
  useTable,
  flexRender,
  createColumnHelper,
  tableFeatures,
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
  rowSelectionFeature,
  type ColumnDef,
  type ColumnSizingState,
  type ColumnVisibilityState,
  type RowSelectionState,
  type Updater,
} from "@tanstack/react-table";
import { Columns3, Copy, Eye, Pencil } from "lucide-react";
import type { ColumnMeta } from "./use-table-meta";
import { formatCell } from "./use-table-meta";
import { ReferenceHoverPreview } from "./reference-hover-preview";
import { RedactedValue } from "./redacted-value";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { useColumnSearch } from "./use-column-search";

type Row = Record<string, unknown>;

// Below this many toggleable columns, scanning the list by eye is easier
// than typing — the search box only earns its keep past that.
const COLUMN_SEARCH_THRESHOLD = 10;

interface Props {
  columns: ColumnMeta[];
  rows: Row[];
  fkLabels: FkLabels;
  sort?: string;
  sortDir: "asc" | "desc";
  onToggleSort: (column: string) => void;
  onRowClick?: (row: Row) => void;
  rowClickable?: boolean;
  viewHref?: (row: Row) => string;
  onEdit?: (row: Row) => void;
  onDuplicate?: (row: Row) => void;
  maxHeight?: string;
  isLoading?: boolean;
  isFetching?: boolean;
  // Controlled column-visibility ("Columns ▾" toggle). Omit to fall back to
  // local, unpersisted state (e.g. the reference picker modal, which doesn't
  // need this to survive reloads).
  columnVisibility?: ColumnVisibilityState;
  onColumnVisibilityChange?: (updater: Updater<ColumnVisibilityState>) => void;
  // Controlled column widths, persisted per-user (see use-column-widths.ts).
  // Omit to fall back to local, unpersisted state.
  columnSizing?: ColumnSizingState;
  onColumnSizingChange?: (updater: Updater<ColumnSizingState>) => void;
  // Phase 8.2 — row-selection checkboxes for bulk actions. Omit to hide the
  // selection column entirely (e.g. the reference picker modal).
  onSelectionChange?: (rows: Row[]) => void;
  // Bump this (e.g. a counter) to force-clear the current row selection —
  // e.g. after "Clear" or a bulk delete completes, independent of `rows`
  // changing (rowSelection already resets whenever `rows` itself changes).
  clearSelectionSignal?: number;
  // Portal target for the "Columns" toggle button — lets the caller place it
  // in its own toolbar row (e.g. alongside Refresh) instead of DataGrid's
  // default right-aligned row above the table. Omit to render it inline.
  columnsButtonContainer?: HTMLElement | null;
}

const features = tableFeatures({
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
  rowSelectionFeature,
});

const helper = createColumnHelper<typeof features, Row>();

// deterministic skeleton cell widths to avoid re-render flicker
const SK_WIDTHS = [72, 55, 88, 64, 91, 48, 76, 60, 83, 44];

// initial width heuristic: short types narrow, references/text wider
function defaultWidth(cm: ColumnMeta): number {
  if (["bool", "int2", "int4", "int8", "date"].includes(cm.col.udtName)) return 120;
  if (cm.ref) return 230;
  if (cm.widget === "datetime") return 180;
  if (cm.widget === "textarea" || cm.widget === "json") return 300;
  return 170;
}

// The heaviest thing this component does is reconcile every visible
// cell (rows × columns) — real cost even at a 50-row page size once a
// table has dozens of columns (FK hover previews, formatCell, etc. per
// cell). Callers (TablePage in particular) hold a lot of unrelated UI
// state — dialogs, selection, sort — in the same component that also
// renders this grid, so any of those toggling forces a fresh render here
// too unless it's short-circuited (see arePropsEqual below, which is what
// actually does the short-circuiting — memo() alone is a no-op without it,
// since every prop here needs its own equality rule to be worth anything).
function DataGridImpl({
  columns,
  rows,
  fkLabels,
  sort,
  sortDir,
  onToggleSort,
  onRowClick,
  rowClickable,
  viewHref,
  onEdit,
  onDuplicate,
  maxHeight = "calc(100vh - 240px)",
  isLoading = false,
  isFetching = false,
  columnVisibility: controlledVisibility,
  onColumnVisibilityChange,
  columnSizing: controlledSizing,
  onColumnSizingChange,
  onSelectionChange,
  clearSelectionSignal,
  columnsButtonContainer,
}: Props) {
  // holding sizing in React state guarantees a re-render on every resize tick
  const [localSizing, setLocalSizing] = useState<ColumnSizingState>({});
  const colSizing = controlledSizing ?? localSizing;
  const setColSizing = onColumnSizingChange ?? setLocalSizing;
  const [localVisibility, setLocalVisibility] = useState<ColumnVisibilityState>({});
  const columnVisibility = controlledVisibility ?? localVisibility;
  const setColumnVisibility = onColumnVisibilityChange ?? setLocalVisibility;
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  // row identity is by index, which only stays valid for the currently-loaded
  // page — drop any stale selection whenever the page's rows change.
  useEffect(() => setRowSelection({}), [rows]);
  useEffect(() => setRowSelection({}), [clearSelectionSignal]);
  // "Columns ▾" search — a wide table can have dozens of columns, so filter
  // the toggle list instead of making the user scroll for one. Cleared
  // whenever the menu closes so it doesn't carry over stale to the next open.
  const [columnsMenuOpen, setColumnsMenuOpen] = useState(false);
  const [columnSearch, setColumnSearch] = useState("");

  const colDefs = useMemo<ColumnDef<typeof features, Row>[]>(
    () => [
      ...(onSelectionChange
        ? [
            helper.display({
              id: "__select",
              size: 32,
              minSize: 32,
              maxSize: 32,
              header: ({ table }) => (
                <Checkbox
                  checked={table.getIsAllRowsSelected()}
                  indeterminate={table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()}
                  onCheckedChange={(v) => table.toggleAllRowsSelected(!!v)}
                  aria-label="Select all rows"
                />
              ),
              cell: ({ row }) => (
                <Checkbox
                  checked={row.getIsSelected()}
                  onCheckedChange={(v) => row.toggleSelected(!!v)}
                  aria-label="Select row"
                />
              ),
            }) as ColumnDef<typeof features, Row>,
          ]
        : []),
      ...columns.map((cm) =>
        helper.accessor((r) => r[cm.col.name], {
          id: cm.col.name,
          header: cm.label,
          size: defaultWidth(cm),
          minSize: 64,
          maxSize: 800,
          cell: (info) => {
            const v = info.getValue<unknown>();
            if (cm.redacted) {
              return <RedactedValue value={v} />;
            }
            const label =
              cm.ref && v != null
                ? fkLabelFor(fkLabels, cm.col.name, info.row.original as Record<string, unknown>)
                : undefined;
            const rawContent = label ? (
              <>
                {label}{" "}
                <span className="rounded border px-1 font-mono text-[10px] text-muted-foreground">{String(v)}</span>
              </>
            ) : (
              (() => {
                const f = formatCell(v, cm.widget, cm.optionLabels);
                return <span className={f.muted ? "text-muted-foreground" : undefined}>{f.icon ?? f.text}</span>;
              })()
            );
            const content =
              cm.ref && v != null ? (
                <ReferenceHoverPreview target={cm.ref} value={v}>
                  {rawContent}
                </ReferenceHoverPreview>
              ) : (
                rawContent
              );
            return content;
          },
        }),
      ),
      ...(viewHref || onEdit || onDuplicate
        ? [
            helper.display({
              id: "__actions",
              size: viewHref && onEdit && onDuplicate ? 132 : 96,
              header: () => null,
              cell: ({ row }) => (
                <div className="flex items-center justify-end">
                  <ButtonGroup>
                    {viewHref && (
                      <Button
                        variant="secondary"
                        title="View"
                        nativeButton={false}
                        render={<Link href={viewHref(row.original)} onClick={(e) => e.stopPropagation()} />}
                      >
                        <Eye />
                      </Button>
                    )}
                    {onEdit && (
                      <Button
                        variant="secondary"
                        title="Edit"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEdit(row.original);
                        }}
                      >
                        <Pencil />
                      </Button>
                    )}
                    {onDuplicate && (
                      <Button
                        variant="secondary"
                        title="Duplicate"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicate(row.original);
                        }}
                      >
                        <Copy />
                      </Button>
                    )}
                  </ButtonGroup>
                </div>
              ),
            }) as ColumnDef<typeof features, Row>,
          ]
        : []),
    ],
    [columns, fkLabels, onSelectionChange, viewHref, onEdit, onDuplicate],
  );

  const table = useTable({
    features,
    data: rows,
    columns: colDefs,
    state: { columnSizing: colSizing, columnVisibility, rowSelection },
    onColumnSizingChange: setColSizing,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    columnResizeMode: "onChange",
    enableRowSelection: !!onSelectionChange,
  });

  // notify the parent with actual row objects whenever selection changes
  useEffect(() => {
    if (!onSelectionChange) return;
    onSelectionChange(table.getSelectedRowModel().rows.map((r) => r.original));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowSelection]);

  const leafColumns = table.getVisibleLeafColumns();
  const totalWidth = table.getTotalSize();
  const allLeafColumns = table.getAllLeafColumns();
  const toggleableColumns = useMemo(
    () => allLeafColumns.filter((c) => c.id !== "__select" && c.id !== "__actions"),
    [allLeafColumns],
  );
  const searchedColumns = useColumnSearch(toggleableColumns, columns, columnSearch);

  const columnsMenu = (
    <DropdownMenu
      open={columnsMenuOpen}
      onOpenChange={(open) => {
        setColumnsMenuOpen(open);
        if (!open) setColumnSearch("");
      }}
    >
      <DropdownMenuTrigger render={<Button variant="secondary" size="sm" className="gap-1.5 bg-card" />}>
        <Columns3 className="size-3.5" />
        Columns
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuGroup>
          <div className="flex items-center justify-between gap-2 px-2 py-1">
            <DropdownMenuLabel className="p-0 whitespace-nowrap">Toggle columns</DropdownMenuLabel>
            <div className="flex items-center">
              <Button
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[11px]"
                // One state update for every column at once — not a
                // toggleVisibility() loop, which dispatches (and therefore
                // persists) one column at a time.
                onClick={() =>
                  table.setColumnVisibility((old) => ({
                    ...old,
                    ...Object.fromEntries(toggleableColumns.map((c) => [c.id, true])),
                  }))
                }
              >
                All
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[11px]"
                onClick={() =>
                  table.setColumnVisibility((old) => ({
                    ...old,
                    ...Object.fromEntries(toggleableColumns.map((c) => [c.id, false])),
                  }))
                }
              >
                None
              </Button>
            </div>
          </div>
          {toggleableColumns.length > COLUMN_SEARCH_THRESHOLD && (
            <div className="px-1.5 pb-1">
              <Input
                type="search"
                value={columnSearch}
                onChange={(e) => setColumnSearch(e.target.value)}
                // stop the keystroke from reaching the menu's roving-focus /
                // typeahead handling — otherwise letters jump-select items
                // instead of typing into the box.
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Search columns…"
                className="h-7 text-[12px]"
              />
            </div>
          )}
          <DropdownMenuSeparator />
          {searchedColumns.map(({ column, cm }) => (
            <DropdownMenuCheckboxItem
              key={column.id}
              checked={column.getIsVisible()}
              onCheckedChange={(checked) => column.toggleVisibility(checked)}
              closeOnClick={false}
            >
              {cm?.label ?? column.id}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div>
      {columnsButtonContainer ? (
        createPortal(columnsMenu, columnsButtonContainer)
      ) : (
        <div className="flex justify-end mb-2">{columnsMenu}</div>
      )}

      <div className="relative">
        <RefetchBar isFetching={!!isFetching} isLoading={!!isLoading} />
        <div className="overflow-auto rounded-md border bg-card" style={{ maxHeight }}>
          <Table style={{ tableLayout: "fixed", width: totalWidth, minWidth: totalWidth }}>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="hover:bg-transparent">
                  {hg.headers.map((header) => {
                    const w = header.getSize();
                    // the leading row-selection column (Phase 8.2) and the
                    // trailing view/edit actions column have no ColumnMeta —
                    // they're UI controls, not data columns.
                    if (header.column.id === "__select") {
                      return (
                        <TableHead
                          key={header.id}
                          className="sticky top-0 z-1 bg-card"
                          style={{ width: w, minWidth: w, maxWidth: w }}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </TableHead>
                      );
                    }
                    if (header.column.id === "__actions") {
                      return (
                        <TableHead
                          key={header.id}
                          className="sticky top-0 right-0 z-2 border-r bg-card"
                          style={{ width: w, minWidth: w, maxWidth: w }}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </TableHead>
                      );
                    }
                    const cm = columns.find((c) => c.col.name === header.column.id)!;
                    const active = sort === header.column.id;
                    return (
                      <Tooltip key={header.id}>
                        <TooltipTrigger
                          render={
                            <TableHead
                              className="sticky top-0 z-1 overflow-hidden bg-card"
                              style={{ width: w, minWidth: w, maxWidth: w }}
                            >
                              <span
                                className="block cursor-pointer truncate pr-3"
                                onClick={() => onToggleSort(header.column.id)}
                              >
                                {flexRender(header.column.columnDef.header, header.getContext())}
                                {active && <span className="text-primary"> {sortDir === "asc" ? "▲" : "▼"}</span>}
                              </span>
                              {/* The grab area stays a comfortable 4px, but its
                                  right edge draws a 1px rule so every column shows a
                                  divider at rest. That was invisible before —
                                  transparent until hover — so the header read as one
                                  undivided strip and nothing suggested the columns
                                  could be resized at all. Tints on hover, goes solid
                                  while dragging. */}
                              <span
                                onMouseDown={header.getResizeHandler()}
                                onTouchStart={header.getResizeHandler()}
                                onDoubleClick={() => header.column.resetSize()}
                                onClick={(e) => e.stopPropagation()}
                                className={`absolute top-0 right-0 z-2 h-full w-1 cursor-col-resize touch-none border-r select-none transition-colors ${
                                  header.column.getIsResizing()
                                    ? "border-primary bg-primary/20"
                                    : "border-border hover:border-primary/60 hover:bg-primary/10"
                                }`}
                              />
                            </TableHead>
                          }
                        />
                        <TooltipContent className="flex-col items-start gap-0.5">
                          <span className="max-w-64 truncate">{cm.col.name}</span>
                          <span className="max-w-64 truncate text-background/95">
                            {cm.col.dataType}
                            {cm.col.nullable ? "" : " · not null"}
                          </span>
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {isLoading && rows.length === 0
                ? Array.from({ length: 10 }, (_, ri) => (
                    <TableRow key={`sk-${ri}`} className="hover:bg-transparent">
                      {leafColumns.map((col, ci) => {
                        const w = col.getSize();
                        return (
                          <TableCell key={col.id} style={{ width: w, minWidth: w, maxWidth: w }}>
                            <div
                              className="h-3 animate-pulse rounded bg-muted"
                              style={{
                                width: `${SK_WIDTHS[(ri * 3 + ci) % SK_WIDTHS.length]}%`,
                              }}
                            />
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))
                : table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      // Only onRowClick/rowClickable makes the whole row a
                      // click target (record page, reference picker). When a
                      // caller uses the pinned view/edit actions column
                      // instead, the row itself isn't clickable, so the base
                      // hover highlight would be misleading.
                      className={`group ${rowClickable ? "cursor-pointer" : "hover:bg-transparent"}`}
                      onClick={() => onRowClick?.(row.original)}
                    >
                      {row.getVisibleCells().map((cell) => {
                        const v = cell.getValue<unknown>();
                        const w = cell.column.getSize();
                        return (
                          <TableCell
                            key={cell.id}
                            className={
                              cell.column.id === "__actions"
                                ? "sticky right-0 z-1 border-r border-transparent bg-card group-hover:border-border"
                                : "truncate"
                            }
                            style={{ width: w, minWidth: w, maxWidth: w }}
                            title={typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "")}
                            onClick={cell.column.id === "__select" ? (e) => e.stopPropagation() : undefined}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

// `columns` is trusted via plain reference equality, same as
// columnVisibility/columnSizing below — all three are expected to come from
// a memoized source upstream (meta.columns is already stable via
// useTableMeta's own useMemo; TablePage's `visibleCols` wraps its `.filter()`
// over that in a useMemo too) rather than being rebuilt fresh every render.
// Iterates every prop rather than hand-listing them, so a prop added to
// `Props` later is compared automatically instead of silently being missed
// here. Function-typed props (onToggleSort, onEdit, etc.) are the one
// deliberate exception, skipped entirely: each one's actual behavior is
// fully determined by other props already compared here (or by stable
// setState setters), so a fresh closure every render is expected and safe
// to treat as unchanged, not a sign anything really changed.
function arePropsEqual(prev: Props, next: Props): boolean {
  for (const key of Object.keys(next) as (keyof Props)[]) {
    const prevValue = prev[key];
    const nextValue = next[key];
    if (typeof prevValue === "function" || typeof nextValue === "function") continue;
    if (!Object.is(prevValue, nextValue)) return false;
  }
  return true;
}

export const DataGrid = memo(DataGridImpl, arePropsEqual);
