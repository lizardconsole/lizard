"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { NUL } from "@/lib/utils";
import { effectiveKey } from "@/lib/introspect/heuristics";
import Link from "next/link";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { RowEditor } from "@/components/browse/row-editor";
import { DataGrid } from "@/components/browse/data-grid";
import { useColumnVisibility } from "@/components/browse/use-column-visibility";
import { useColumnWidths } from "@/components/browse/use-column-widths";
import { useTablePrefs } from "@/components/browse/use-table-prefs";
import { useGridState } from "@/components/browse/use-grid-state";
import { RefetchBar } from "@/components/browse/refetch-bar";
import { ViewTabs } from "@/components/browse/view-tabs";
import { TableSearchBar } from "@/components/browse/table-search-bar";
import {
  availableViews,
  kanbanGroupColumns,
  dateColumns,
  selfRefColumn,
  type ViewType,
} from "@/components/browse/view-types";
import {
  GalleryView,
  CalendarView,
  TreeView,
  currentCalendarCursor,
  type CalendarCursor,
} from "@/components/browse/table-views";
import { KanbanView } from "@/components/browse/kanban-view";
import { ImportCsvDialog } from "@/components/browse/import-csv-dialog";
import { ExportDialog } from "@/components/export-dialog";
import {
  useSchemaParam,
  recordHref,
  recordEditHref,
  recordNewHref,
  schemaHref,
} from "@/components/browse/use-schema-param";
import { useRowEditorMode } from "@/components/browse/use-row-editor-mode";
import { dataApiUrl } from "@/components/browse/data-api";
import { useGroupedRows } from "@/components/browse/use-grouped-rows";
import { useSavedViews } from "@/components/browse/use-saved-views";
import { ColumnsSelect } from "@/components/browse/columns-select";
import type { FkLabels, SavedViewConfig, RowListResponse } from "@/lib/types";
import type { FilterSet } from "@/lib/data/filters";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { RefreshCw, Columns3, Download, Upload, Plus } from "lucide-react";
import { feature } from "@/components/feature-flags";
import { useInterval } from "@/hooks/use-interval";
import { useConfirm } from "@/hooks/alert";
import { useQueryParams } from "@/hooks/use-query-param";
import { request } from "@/lib/request";

const EMPTY_ROWS: Record<string, unknown>[] = [];
const EMPTY_FK_LABELS: FkLabels = {};
const CALENDAR_QUERY_KEYS = ["cal-y", "cal-m"] as const;
const CALENDAR_QUERY_TYPES = { "cal-y": Number, "cal-m": Number } as const;

export default function TablePage() {
  const params = useParams<{
    connection: string;
    table: string;
  }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const schema = useSchemaParam();
  const {
    meta,
    isLoading: catalogLoading,
    error: catalogError,
  } = useTableMeta(params.connection, schema, params.table);

  const rowEditorMode = useRowEditorMode(meta ?? null);

  const { data: savedViews } = useSavedViews(meta?.connectionId, meta?.resolvedSchema, params.table);

  const gridKey = [params.connection, schema ?? "", params.table].join(NUL);
  const {
    page,
    sort,
    sortDir,
    filterSet,
    filterOpen,
    search,
    setPage,
    setSort,
    setSortDir,
    setFilterSet,
    setFilterOpen,
    setSearch,
  } = useGridState(gridKey);
  const [editing, setEditing] = useState<Record<string, unknown> | null | "new">();
  const [duplicating, setDuplicating] = useState<Record<string, unknown> | null>(null);
  const [viewType, setViewType] = useState<ViewType>("table");
  const [groupBy, setGroupBy] = useState<string | undefined>();
  const [dateField, setDateField] = useState<string | undefined>();
  const [calendarQuery, setCalendarQuery] = useQueryParams(CALENDAR_QUERY_KEYS, 0, CALENDAR_QUERY_TYPES);
  const calendarCursor = useMemo<CalendarCursor>(() => {
    const fallback = currentCalendarCursor();
    const y = calendarQuery["cal-y"];
    const m = calendarQuery["cal-m"];
    if (!Number.isInteger(y) || y <= 0) return fallback;
    if (!Number.isInteger(m) || m < 1 || m > 12) return fallback;
    return { y, m: m - 1 };
  }, [calendarQuery["cal-y"], calendarQuery["cal-m"]]);
  const setCalendarCursor = (next: CalendarCursor) => {
    setCalendarQuery({ "cal-y": next.y, "cal-m": next.m + 1 });
  };
  // Phase 8.8 — Grafana-style auto-refresh, default off (ms; 0 = off).
  const [refreshMs, setRefreshMs] = useState(0);
  const [columnVisibility, setColumnVisibility, columnPrefsLoaded] = useColumnVisibility(
    meta?.connectionId,
    meta?.resolvedSchema,
    params.table,
  );
  const [columnSizing, setColumnSizing] = useColumnWidths(meta?.connectionId, meta?.resolvedSchema, params.table);
  const [tablePrefs, setTablePref, tablePrefsLoaded] = useTablePrefs(
    meta?.connectionId,
    meta?.resolvedSchema,
    params.table,
  );
  const [selectedRows, setSelectedRows] = useState<Record<string, unknown>[]>([]);
  const [clearSelectionSignal, setClearSelectionSignal] = useState(0);
  const clearSelection = () => {
    setSelectedRows([]);
    setClearSelectionSignal((n) => n + 1);
  };
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const confirmBulkDelete = useConfirm({ description: "This can't be undone." });
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Portal target so DataGrid's "Columns" button can render in the toolbar
  // row (next to Refresh) instead of its own row above the grid — a callback
  // ref (not useRef) since we need the DOM node to trigger a render once set.
  const [columnsButtonSlot, setColumnsButtonSlot] = useState<HTMLDivElement | null>(null);

  // Needed above the early returns below since hooks can't be conditional —
  // computed defensively (meta may still be undefined on first render).
  const groupCols = meta ? kanbanGroupColumns(meta) : [];
  const dateCols = meta ? dateColumns(meta) : [];
  const activeGroupBy = groupBy ?? groupCols[0]?.col.name;
  const activeDateField = dateField ?? dateCols[0]?.col.name;
  // Phase 8.4 — alternate view types this table supports + group/date pickers.
  const views = meta ? availableViews(meta, savedViews ?? []) : [];

  // Which saved view (if any) is currently applied — hoisted above the early
  // returns (with everything below it) since the URL-restore effect further
  // down needs to call applyView/setActiveViewId, and hooks can't follow a
  // conditional return.
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  // saved-views (Phase 8.3): capture / restore the browsing state
  const viewConfig: SavedViewConfig = {
    filterSet,
    sort,
    sortDir,
    search,
    columnVisibility,
    viewType,
    groupBy: activeGroupBy ?? null,
    refreshMs,
  };
  const applyView = (c: SavedViewConfig) => {
    setFilterSet((c.filterSet as FilterSet) ?? { combinator: "and", conditions: [] });
    setSort(c.sort);
    setSortDir(c.sortDir ?? "asc");
    setSearch(c.search ?? "");
    if (c.columnVisibility) setColumnVisibility(c.columnVisibility);
    if (c.viewType && views.includes(c.viewType)) setViewType(c.viewType);
    if (c.groupBy) setGroupBy(c.groupBy);
    setRefreshMs(c.refreshMs ?? 0);
    setPage(0);
  };

  // Reflects the active view in the URL (?view=) so reload/share/back-forward
  // preserve it — a built-in type's own name, or a saved view's id. Omitted
  // entirely for the default "table" view with no saved view active, so a
  // plain browse URL stays clean. Same router.replace(..., { scroll: false })
  // shallow-update pattern used for other URL-backed UI state.
  function setUrlView(value: string | null) {
    const q = new URLSearchParams(searchParams);
    if (value) q.set("view", value);
    else q.delete("view");
    router.replace(`?${q.toString()}`, { scroll: false });
  }

  // Apply the active view once, after everything needed to validate it has
  // loaded — a ref (not state) so this never re-fires and clobbers a manual
  // change made afterward. Gated on tablePrefsLoaded/savedViews (not just
  // `meta`): both fetches are async, so checking only `meta` would fire (and
  // permanently mark itself done) on the render before the real values ever
  // arrive. A URL ?view= (a shared/bookmarked link) takes priority over the
  // user's own last-used preference; falls through to that preference when
  // there's no ?view= or it doesn't resolve to anything real.
  const appliedSavedPrefs = useRef(false);
  useEffect(() => {
    if (appliedSavedPrefs.current || !meta || !tablePrefsLoaded || !savedViews) return;
    const urlView = searchParams.get("view");
    const urlSavedView = urlView ? savedViews.find((v) => v.id === urlView && !v.config.builtIn) : undefined;
    if (urlView && views.includes(urlView as ViewType)) {
      setViewType(urlView as ViewType);
    } else if (urlSavedView) {
      applyView(urlSavedView.config);
      setActiveViewId(urlSavedView.id);
    } else {
      const savedViewType = tablePrefs.viewType;
      if (typeof savedViewType === "string" && views.includes(savedViewType as ViewType)) {
        setViewType(savedViewType as ViewType);
      }
      const savedGroupBy = tablePrefs.groupBy;
      if (typeof savedGroupBy === "string" && kanbanGroupColumns(meta).some((c) => c.col.name === savedGroupBy)) {
        setGroupBy(savedGroupBy);
      }
      const savedDateField = tablePrefs.dateField;
      if (typeof savedDateField === "string" && dateColumns(meta).some((c) => c.col.name === savedDateField)) {
        setDateField(savedDateField);
      }
    }
    appliedSavedPrefs.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, tablePrefsLoaded, savedViews, tablePrefs.viewType, tablePrefs.groupBy, tablePrefs.dateField]);

  const pageSize = 50;
  // Only the table view fetches a narrowed set: gallery, tree and calendar read
  // these same rows for their card, parent and date fields, which the grid's
  // toggles know nothing about. Undefined means "everything not hidden by an
  // override", exactly as before. The server adds back what it structurally
  // needs (key, sort, FK label inputs) — see selectColumnsFor.
  const visibleColumns = useMemo(() => {
    if (!meta || viewType !== "table") return undefined;
    const hidden = Object.entries(columnVisibility).filter(([, visible]) => !visible);
    if (hidden.length === 0) return undefined;
    const hiddenNames = new Set(hidden.map(([col]) => col));
    return meta.columns.map((cm) => cm.col.name).filter((name) => !hiddenNames.has(name));
  }, [meta, viewType, columnVisibility]);

  // Memoized so DataGrid's `columns` prop stays referentially stable across
  // renders that don't touch `meta` — meta.columns is itself already stable
  // (see useTableMeta's own useMemo), but `.filter()` here would otherwise
  // build a fresh array every render regardless, defeating DataGrid's memo
  // on the one prop it can't cheaply compare by content.
  const visibleCols = useMemo(() => meta?.columns.filter((c) => !c.hidden && !c.hiddenInGrid) ?? [], [meta]);

  const {
    data,
    isLoading: rowsPending,
    isFetching,
    error,
    refetch,
  } = useQuery<RowListResponse>({
    queryKey: [
      "rows",
      params.connection,
      schema,
      params.table,
      page,
      sort,
      sortDir,
      filterSet,
      search,
      visibleColumns?.join(NUL),
    ],
    queryFn: async ({ signal }) => {
      const qs: Record<string, string | string[] | undefined> = {
        page: String(page),
        pageSize: String(pageSize),
        ...(sort ? { sort, sortDir } : {}),
        ...(filterSet.conditions.length
          ? {
              filters: JSON.stringify(filterSet.conditions),
              combinator: filterSet.combinator,
            }
          : {}),
        ...(search ? { search } : {}),
        ...(visibleColumns ? { columns: visibleColumns } : {}),
      };
      // Every keystroke in a filter/search box, every sort/page change,
      // supersedes this query — without `signal` the OLD request (possibly
      // an unindexed scan) kept running server-side to completion for a
      // result nobody was going to look at.
      return request<RowListResponse>(
        dataApiUrl({
          connection: params.connection,
          table: params.table,
          schema: meta!.schema,
          params: qs,
        }),
        { signal },
      );
    },
    placeholderData: keepPreviousData,
    // Both preferences are inputs to this query — the column selection, and the
    // view type that decides whether a selection is sent at all. Firing before
    // they land means one wide request against the defaults, then a second when
    // they arrive.
    enabled: !!meta && columnPrefsLoaded && tablePrefsLoaded,
  });

  // A disabled query reports as idle, not loading — but as far as the grid is
  // concerned, waiting on the preferences that shape the request is loading.
  const isLoading = rowsPending || !columnPrefsLoaded || !tablePrefsLoaded;

  const {
    data: groupedData,
    isLoading: groupedLoading,
    isFetching: groupedFetching,
    refetch: refetchGrouped,
  } = useGroupedRows({
    connection: params.connection,
    schema: meta?.schema,
    table: params.table,
    viewType,
    groupBy: activeGroupBy,
    dateField: activeDateField,
    calendarCursor,
    sort,
    sortDir,
    filters: filterSet.conditions,
    combinator: filterSet.combinator,
    search,
    enabled: !!meta,
  });

  // Phase 8.8 — Grafana-style auto-refresh (off by default; no LISTEN/NOTIFY,
  // see PLAN.md §8.8 for why: a trigger-based approach would need DDL on the
  // target DB).
  useInterval(() => refetch(), refreshMs > 0 ? refreshMs : null);

  if (catalogLoading) return <PagePad>Loading catalog…</PagePad>;
  if (catalogError) return <PagePad style={{ color: "var(--destructive)" }}>Failed to load catalog.</PagePad>;
  if (!meta)
    return (
      <PagePad>
        Table {schema ? `${schema}.` : ""}
        {params.table} not found on “{params.connection}”.
      </PagePad>
    );

  const parentField = selfRefColumn(meta);
  // ColumnsSelect keys items by `.name` — adapt ColumnMeta (label lives at
  // `.label`, the real column name at `.col.name`) into that shape so the
  // picker stays searchable once a table has many candidate columns.
  const groupColItems = groupCols.map((c) => ({ ...c, name: c.label }));
  const activeGroupColItem = groupColItems.find((c) => c.col.name === activeGroupBy) ?? null;
  const dateColItems = dateCols.map((c) => ({ ...c, name: c.label }));
  const activeDateColItem = dateColItems.find((c) => c.col.name === activeDateField) ?? null;

  const rowKey = effectiveKey(meta.table);
  const viewHrefFor = (row: Record<string, unknown>) => {
    const pkObj: Record<string, unknown> = {};
    for (const k of rowKey) pkObj[k] = row[k];
    return recordHref({
      connection: params.connection,
      schema: meta.schema,
      table: params.table,
      params: { pk: JSON.stringify(pkObj) },
    });
  };
  const openRow = (row: Record<string, unknown>) => {
    if (rowKey.length === 0) return;
    router.push(viewHrefFor(row));
  };
  const pkOf = (row: Record<string, unknown>) => {
    const pkObj: Record<string, unknown> = {};
    for (const k of rowKey) pkObj[k] = row[k];
    return pkObj;
  };
  const editRow = (row: Record<string, unknown>) => {
    if (rowEditorMode === "page") {
      router.push(
        recordEditHref({
          connection: params.connection,
          schema: meta.schema,
          table: params.table,
          params: { pk: JSON.stringify(pkOf(row)) },
        }),
      );
    } else {
      setEditing(row);
    }
  };
  const duplicateRow = (row: Record<string, unknown>) => {
    if (rowEditorMode === "page") {
      router.push(
        recordNewHref({
          connection: params.connection,
          schema: meta.schema,
          table: params.table,
          duplicateFromPk: pkOf(row),
        }),
      );
    } else {
      setDuplicating(row);
    }
  };

  // Phase 8.2 — bulk delete needs a real, writable key (primary key or first
  // unique constraint) to target rows.
  const canBulkDelete = meta.writable && rowKey.length > 0;
  const bulkDelete = async () => {
    if (!(await confirmBulkDelete(`Delete ${selectedRows.length} row${selectedRows.length === 1 ? "" : "s"}?`))) return;
    setBulkDeleting(true);
    try {
      for (const row of selectedRows) {
        const pk: Record<string, unknown> = {};
        for (const k of rowKey) pk[k] = row[k];
        await request.del(
          dataApiUrl({ connection: params.connection, table: params.table, path: "row", schema: meta.schema }),
          { pk },
        );
      }
      clearSelection();
      refetch();
    } finally {
      setBulkDeleting(false);
    }
  };

  const toggleSort = (col: string) => {
    if (sort === col) {
      if (sortDir === "asc") setSortDir("desc");
      else {
        setSort(undefined);
        setSortDir("asc");
      }
    } else {
      setSort(col);
      setSortDir("asc");
    }
    setPage(0);
  };

  return (
    <div>
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: params.connection, link: `/browse/${params.connection}` },
          { label: meta.label },
        ]}
      />
      <div className="flex items-start justify-between gap-2 mb-1 flex-wrap">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold">{meta.label}</h1>
            {meta.isView && (
              <span className="tag" style={{ color: "var(--warning)" }}>
                view · read-only
              </span>
            )}
          </div>
          {meta.table.comment && (
            <p className="text-[13px] mt-1" style={{ color: "var(--muted-foreground)" }}>
              {meta.table.comment}
            </p>
          )}
        </div>
        <div className="flex gap-1">
          {/* Info and Customize were the same page in two states — one button
              now, opening the schema page in its read mode. */}
          <Button
            variant="secondary"
            nativeButton={false}
            render={
              <Link href={schemaHref({ connection: params.connection, schema: meta.schema, table: params.table })} />
            }
          >
            <Columns3 className="size-3.5" /> Schema
          </Button>
          <ButtonGroup>
            {feature("export") && (
              <Button
                variant="secondary"
                size="icon"
                aria-label="Export"
                title="Export"
                onClick={() => setExporting(true)}
              >
                <Download className="size-3.5" />
              </Button>
            )}
            {meta.writable && feature("import") && (
              <Button
                variant="secondary"
                size="icon"
                aria-label="Import CSV"
                title="Import CSV"
                onClick={() => setImporting(true)}
              >
                <Upload className="size-3.5" />
              </Button>
            )}
          </ButtonGroup>
          {meta.writable && (
            <Button
              onClick={() =>
                rowEditorMode === "page"
                  ? router.push(
                      recordNewHref({ connection: params.connection, schema: meta.schema, table: params.table }),
                    )
                  : setEditing("new")
              }
            >
              <Plus className="size-3.5" /> New row
            </Button>
          )}
        </div>
      </div>

      {/* search + filter toolbar */}
      <div className="mt-4 mb-3">
        <TableSearchBar
          columns={meta.columns.filter((c) => !c.hidden)}
          target={{ connection: params.connection, schema: meta.schema, table: params.table }}
          indexedColumns={meta.table.indexedColumns}
          displayColumn={meta.displayColumn}
          filterSet={filterSet}
          onFilterChange={(s) => {
            setFilterSet(s);
            setPage(0);
          }}
          filterOpen={filterOpen}
          onFilterOpenChange={setFilterOpen}
          search={search}
          onSearchChange={(s) => {
            setSearch(s);
            setPage(0);
          }}
          isLoading={isFetching && !isLoading}
        />
      </div>

      {error && (
        <p className="text-[13px] mb-3" style={{ color: "var(--destructive)" }}>
          {(error as Error).message}
        </p>
      )}

      {/* Phase 8.4 — view-type switcher (table stays the source of truth for
        pagination; alternate views render the currently-loaded page). Saved
        views (named filter/sort/column bundles) live in the same tab row —
        see ViewTabs — rather than a separate "▤ Views" dropdown. */}
      <div className="flex items-center gap-1 mb-3 flex-wrap">
        <ViewTabs
          connectionId={meta.connectionId}
          connectionName={params.connection}
          schema={meta.resolvedSchema}
          table={params.table}
          builtInTypes={views}
          viewType={viewType}
          onSelectBuiltIn={(v) => {
            setViewType(v);
            setTablePref("viewType", v);
            setActiveViewId(null);
            setUrlView(v === "table" ? null : v);
          }}
          currentConfig={viewConfig}
          activeViewId={activeViewId}
          onApplySavedView={(v) => {
            applyView(v.config);
            setActiveViewId(v.id);
            setUrlView(v.id);
          }}
        />
        {viewType === "kanban" && groupCols.length > 1 && (
          <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            Group by
            <ColumnsSelect
              items={groupColItems}
              value={activeGroupColItem}
              onChange={(c) => {
                if (!c) return;
                setGroupBy(c.col.name);
                setTablePref("groupBy", c.col.name);
              }}
              placeholder="Select column…"
              className="w-40"
            />
          </div>
        )}
        {viewType === "calendar" && dateCols.length > 1 && (
          <div className="flex items-center gap-1.5 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
            By
            <ColumnsSelect
              items={dateColItems}
              value={activeDateColItem}
              onChange={(c) => {
                if (!c) return;
                setDateField(c.col.name);
                setTablePref("dateField", c.col.name);
              }}
              placeholder="Select column…"
              className="w-40"
            />
          </div>
        )}
        <div className="flex w-full sm:w-auto sm:ml-auto items-center justify-end gap-1">
          {viewType === "table" && <div ref={setColumnsButtonSlot} />}
          <ButtonGroup>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label="Refresh"
              onClick={() => (viewType === "kanban" || viewType === "calendar" ? refetchGrouped() : refetch())}
            >
              <RefreshCw
                className={`size-3.5 ${(viewType === "kanban" || viewType === "calendar" ? groupedFetching : isFetching) ? "animate-spin" : ""}`}
              />
            </Button>
            <AutoRefreshSelect value={refreshMs} onChange={setRefreshMs} showIcon={false} />
          </ButtonGroup>
        </div>
      </div>
      {viewType === "table" && canBulkDelete && selectedRows.length > 0 && (
        <div
          className="flex items-center gap-3 mb-2 px-3 py-2 rounded-md"
          style={{ background: "var(--primary-soft)" }}
        >
          <span className="text-[13px]" style={{ color: "var(--primary)" }}>
            {selectedRows.length} selected
          </span>
          <Button variant="destructive" size="sm" disabled={bulkDeleting} onClick={bulkDelete}>
            {bulkDeleting ? "Deleting…" : "🗑 Delete selected"}
          </Button>
          <Button variant="ghost" size="sm" onClick={clearSelection}>
            Clear
          </Button>
        </div>
      )}

      {viewType === "table" && (
        <DataGrid
          columns={visibleCols}
          rows={data?.rows ?? EMPTY_ROWS}
          fkLabels={data?.fkLabels ?? EMPTY_FK_LABELS}
          isLoading={isLoading}
          isFetching={isFetching}
          sort={sort}
          sortDir={sortDir}
          onToggleSort={toggleSort}
          columnVisibility={columnVisibility}
          onColumnVisibilityChange={setColumnVisibility}
          columnSizing={columnSizing}
          onColumnSizingChange={setColumnSizing}
          viewHref={rowKey.length > 0 ? viewHrefFor : undefined}
          onEdit={rowKey.length > 0 && meta.writable ? editRow : undefined}
          onDuplicate={rowKey.length > 0 && meta.writable ? duplicateRow : undefined}
          onSelectionChange={canBulkDelete ? setSelectedRows : undefined}
          clearSelectionSignal={clearSelectionSignal}
          columnsButtonContainer={columnsButtonSlot}
        />
      )}
      {viewType === "gallery" && (
        <div className="relative">
          <RefetchBar isFetching={isFetching} isLoading={isLoading} />
          <GalleryView meta={meta} rows={data?.rows ?? EMPTY_ROWS} onOpen={openRow} />
        </div>
      )}
      {viewType === "kanban" && activeGroupBy && (
        <div className="relative">
          {/* Kanban is driven by the grouped fetch (use-grouped-rows.ts), not
            the table's flat page — see KanbanView's groupCounts prop. */}
          <RefetchBar isFetching={groupedFetching} isLoading={groupedLoading} />
          <KanbanView
            meta={meta}
            rows={groupedData?.rows ?? EMPTY_ROWS}
            fkLabels={groupedData?.fkLabels ?? EMPTY_FK_LABELS}
            groupBy={activeGroupBy}
            groupCounts={groupedData?.groupCounts}
            onOpen={openRow}
            onChanged={() => refetchGrouped()}
          />
        </div>
      )}
      {viewType === "calendar" && activeDateField && (
        <div className="relative">
          {/* Calendar is driven by the grouped fetch (use-grouped-rows.ts),
            scoped server-side to the visible month and per-day, not the
            table's flat page. */}
          <RefetchBar isFetching={groupedFetching} isLoading={groupedLoading} />
          <CalendarView
            meta={meta}
            rows={groupedData?.rows ?? EMPTY_ROWS}
            dateField={activeDateField}
            groupCounts={groupedData?.groupCounts}
            cursor={calendarCursor}
            onCursorChange={setCalendarCursor}
            onOpen={openRow}
          />
        </div>
      )}
      {viewType === "tree" && parentField && (
        <div className="relative">
          <RefetchBar isFetching={isFetching} isLoading={isLoading} />
          <TreeView meta={meta} rows={data?.rows ?? EMPTY_ROWS} parentField={parentField} onOpen={openRow} />
        </div>
      )}
      {(() => {
        const grouped = viewType === "kanban" || viewType === "calendar";
        const empty = grouped
          ? !groupedLoading && groupedData?.rows.length === 0
          : !isLoading && data?.rows.length === 0;
        return (
          empty && (
            <p className="px-1 py-6 text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              No rows{filterSet.conditions.length ? " match the filters" : ""}.
            </p>
          )
        );
      })()}

      {/* Kanban/Calendar aren't paginated — they show every group's top-N in
        one grouped fetch (use-grouped-rows.ts), so a page control tied to the
        table's flat query wouldn't do anything there. */}
      {viewType !== "kanban" && viewType !== "calendar" && (
        <div className="flex items-center gap-3 mt-3 text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            ← Prev
          </Button>
          <span>
            Page {page + 1}
            {data?.total != null && <> · {data.total.toLocaleString()} rows</>}
          </span>
          <Button variant="secondary" size="sm" disabled={!data?.hasMore} onClick={() => setPage((p) => p + 1)}>
            Next →
          </Button>
        </div>
      )}

      {editing !== undefined && (
        <RowEditor
          meta={meta}
          row={editing === "new" ? null : (editing as Record<string, unknown>)}
          refetchOnOpen={editing !== "new"}
          pageHref={
            editing === "new"
              ? recordNewHref({ connection: params.connection, schema: meta.schema, table: params.table })
              : recordEditHref({
                  connection: params.connection,
                  schema: meta.schema,
                  table: params.table,
                  params: { pk: JSON.stringify(pkOf(editing as Record<string, unknown>)) },
                })
          }
          onClose={() => setEditing(undefined)}
        />
      )}
      {duplicating && (
        <RowEditor
          meta={meta}
          row={null}
          duplicateFrom={duplicating}
          pageHref={recordNewHref({
            connection: params.connection,
            schema: meta.schema,
            table: params.table,
            duplicateFromPk: pkOf(duplicating),
          })}
          onClose={() => setDuplicating(null)}
        />
      )}
      {importing && <ImportCsvDialog meta={meta} onClose={() => setImporting(false)} onImported={() => refetch()} />}
      {exporting && (
        <ExportDialog
          source={{
            kind: "table",
            meta,
            visibleColumns,
            currentQuery: { sort, sortDir, filters: filterSet.conditions, combinator: filterSet.combinator, search },
          }}
          onClose={() => setExporting(false)}
        />
      )}
    </div>
  );
}

function PagePad({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div className="text-[14px]" style={{ color: "var(--muted-foreground)", ...style }}>
      {children}
    </div>
  );
}
