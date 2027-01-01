"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ColumnSizingState, ColumnVisibilityState, Updater } from "@tanstack/react-table";
import type { Completion } from "@codemirror/autocomplete";
import type { SQLNamespace } from "@codemirror/lang-sql";
import { config } from "@/config/client";
import { request } from "@/lib/request";
import { search, type RawQueryParams } from "@/lib/query-string";
import { schemaMetaKey } from "@/lib/query-keys";
import { canonicalPkKey } from "@/lib/data/pk-key";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import {
  type AbortOptions,
  type ColumnOverride,
  type ColumnOverridePatch,
  type ConnectionOverrides,
  type FkLabels,
  type HistoryRow,
  type TableEvent,
  type QueryResult,
  type RecordComment,
  type SavedView,
  type CatalogResponse,
  type CatalogTable,
  type TableOverride,
  type VirtualFk,
} from "@/lib/types";
import { resolveColumnOverrides, resolveTableOverride } from "@/lib/introspect/overrides";
import { isPattern } from "@/lib/introspect/virtual-fk";
import { usePageVisible } from "@/hooks/visibility";
import { invalidateConnections, useConnection, useConnectionLookup } from "@/components/connections/hooks";
import { dataApiUrl } from "./data-api";
import { invalidateRecordEntry, invalidateRows } from "./data-queries";
import { patchColumnOverride } from "./save-override";
import { resultSourceTable, rowDetailHrefBuilder } from "./result-row-link";
import { CALENDAR_DAY_DISPLAY_LIMIT, type CalendarCursor } from "./table-views";
import { useSchemaMeta, type ColumnMeta, type TableMeta } from "./use-table-meta";
import type { ViewType } from "./view-types";

export const DEFAULT_MAX_INLINE_VIEWS = 4;

const PERSIST_DEBOUNCE_MS = 500;
const HIDDEN_GRACE = 30_000;
const CALENDAR_PER_GROUP = CALENDAR_DAY_DISPLAY_LIMIT;
const KANBAN_MAX_GROUPS = 20;
const CALENDAR_MAX_GROUPS = 40;

interface ColumnVisibilityChange {
  column: string;
  hidden: boolean;
}

export interface CommentsParams {
  connectionId: string;
  schema: string | null;
  table: string;
  pk: Record<string, unknown>;
}

interface RowResponse {
  row: Record<string, unknown>;
}

export interface GroupedListResponse {
  rows: Record<string, unknown>[];
  groupCounts: Record<string, number>;
  fkLabels: FkLabels;
}

export interface GroupedRowsArgs {
  connection: string;
  schema: string | null;
  table: string;
  viewType: ViewType;
  groupBy: string | undefined;
  dateField: string | undefined;
  calendarCursor: CalendarCursor;
  sort: string | undefined;
  sortDir: "asc" | "desc" | undefined;
  filters: FilterCondition[];
  combinator: Combinator;
  search: string;
  enabled: boolean;
}

export interface UseLiveUpdatesArgs {
  connection: string;
  connectionId: string | undefined;
  schema: string | null;
  table: string;
  pk?: Record<string, unknown>;
  enabled?: boolean;
}

export type ResultRowClick = (row: Record<string, unknown>) => void;

export interface RowHistoryParams {
  connection: string;
  schema: string | null;
  table: string;
  pk: Record<string, unknown>;
}

interface RevisionsResponse {
  revisions: HistoryRow[];
}

export interface TableTarget {
  connection: string;
  schema: string | null;
  table: string;
}

export interface ColumnTarget extends TableTarget {
  column: string;
}

export interface RecordHrefArgs extends TableTarget {
  params?: Record<string, string>;
}

export interface RecordNewHrefArgs extends TableTarget {
  duplicateFromPk?: Record<string, unknown>;
  redirect?: string;
}

export type SchemaTab = "columns" | "relationships" | "constraints" | "settings" | "views" | "graph";

export interface SchemaHrefArgs extends TableTarget {
  tab?: SchemaTab;
  edit?: boolean;
  search?: URLSearchParams;
}

export interface SqlCompletionSchema {
  schema?: SQLNamespace;
  defaultSchema?: string;
  tables?: Record<string, Completion[]>;
}

interface CompletionCache {
  key: string;
  value: SqlCompletionSchema;
}

export function useColumnPatch(meta: TableMeta, override: ColumnOverride | undefined) {
  const qc = useQueryClient();

  return async function patchColumn(column: string, patch: ColumnOverridePatch): Promise<void> {
    await patchColumnOverride({
      connectionId: meta.connectionId,
      schema: override ? override.schema : meta.schema,
      table: override?.table ?? meta.table.name,
      column,
      patch,
    });
    invalidateConnections(qc);
    qc.invalidateQueries({ queryKey: connectionOverridesKey(meta), refetchType: "all" });
    qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
    invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
  };
}

export function useColumnSearch<T extends { id: string }>(toggleableColumns: T[], columns: ColumnMeta[], search: string) {
  const metaByName = useMemo(() => new Map(columns.map((cm) => [cm.col.name, cm] as const)), [columns]);

  return useMemo(() => {
    const q = search.trim().toLowerCase();
    return toggleableColumns
      .map((column) => ({ column, cm: metaByName.get(column.id) }))
      .filter(({ cm, column }) => !q || (cm?.label ?? column.id).toLowerCase().includes(q));
  }, [toggleableColumns, metaByName, search]);
}

export function useColumnVisibility(connectionId: string | undefined, schema: string | null, table: string) {
  const qc = useQueryClient();
  const enabled = !!connectionId && !!table;
  const key = ["column-prefs", connectionId, schema, table];

  const { data, isPending, isError } = useQuery<Record<string, boolean>>({
    queryKey: key,
    queryFn: () =>
      request<Record<string, boolean>>("/api/column-prefs", {
        params: {
          connectionId: connectionId!,
          schema,
          table,
        },
      }),
    enabled: enabled ?? true,
    staleTime: Infinity,
  });

  const columnVisibility = useMemo<ColumnVisibilityState>(() => {
    const out: ColumnVisibilityState = {};
    for (const [col, hidden] of Object.entries(data ?? {})) out[col] = !hidden;
    return out;
  }, [data]);

  function setColumnVisibility(updater: Updater<ColumnVisibilityState>) {
    if (!enabled) return;
    const next = typeof updater === "function" ? updater(columnVisibility) : updater;
    const changed: ColumnVisibilityChange[] = [];
    for (const [col, visible] of Object.entries(next)) {
      if (columnVisibility[col] === visible) continue;
      changed.push({ column: col, hidden: !visible });
    }
    if (changed.length === 0) return;

    qc.setQueryData<Record<string, boolean>>(key, (old) => {
      const out = { ...old };
      for (const c of changed) out[c.column] = c.hidden;
      return out;
    });
    request.post("/api/column-prefs", { connectionId, schema, table, columns: changed }).catch(() => {
      qc.invalidateQueries({ queryKey: key });
    });
  }

  const loaded = !enabled || !isPending || isError;

  return [columnVisibility, setColumnVisibility, loaded] as const;
}

export function useTablePrefs(connectionId: string | undefined, schema: string | null, table: string) {
  const qc = useQueryClient();
  const enabled = !!connectionId && !!table;
  const key = ["table-prefs", connectionId, schema, table];

  const { data, isError } = useQuery<Record<string, unknown>>({
    queryKey: key,
    queryFn: () =>
      request<Record<string, unknown>>("/api/table-prefs", {
        params: { connectionId: connectionId!, schema, table },
      }),
    enabled: enabled ?? true,
    staleTime: Infinity,
  });

  function setPref(prefKey: string, value: unknown) {
    if (!enabled) return;
    qc.setQueryData<Record<string, unknown>>(key, (old) => ({ ...old, [prefKey]: value }));
    if (prefKey === "viewType") {
      qc.setQueryData<Record<string, string>>(useTableViews.key(connectionId, schema), (old) => {
        if (!old) return old;
        const { [table]: _previous, ...rest } = old;
        return typeof value === "string" && value !== "table" ? { ...rest, [table]: value } : rest;
      });
      qc.invalidateQueries({ queryKey: ["table-search"] });
    }
    request.post("/api/table-prefs", { connectionId, schema, table, key: prefKey, value }).catch(() => {
      qc.invalidateQueries({ queryKey: key });
    });
  }

  return [data ?? {}, setPref, data !== undefined || isError] as const;
}

export function useTableViews(connectionId: string | undefined, schema: string | null) {
  const { data } = useQuery<Record<string, string>>({
    queryKey: useTableViews.key(connectionId, schema),
    queryFn: ({ signal }) => request<Record<string, string>>("/api/table-prefs/views", { params: { connectionId, schema }, signal }),
    enabled: !!connectionId,
    staleTime: Infinity,
  });
  return data ?? EMPTY_VIEWS;
}

useTableViews.key = (connectionId: string | undefined, schema: string | null) => ["table-views", connectionId, schema] as const;

const EMPTY_VIEWS: Record<string, string> = {};

export function useVirtualFks(connectionId: string | undefined): VirtualFk[] {
  const { data } = useQuery<VirtualFk[]>({
    queryKey: useVirtualFks.key(connectionId),
    queryFn: ({ signal }) => request<VirtualFk[]>("/api/virtual-fks", { params: { connectionId }, signal }),
    enabled: !!connectionId,
  });
  return data ?? EMPTY_VIRTUAL_FKS;
}

useVirtualFks.key = (connectionId?: string) => (connectionId ? (["virtual-fks", connectionId] as const) : (["virtual-fks"] as const));

const EMPTY_VIRTUAL_FKS: VirtualFk[] = [];

export interface TableOverrides {
  table: TableOverride | null;
  columns: ColumnOverride[];
  patternTable: TableOverride | null;
  loaded: boolean;
  current: boolean;
}

export interface ConnectionOverridesState {
  overrides: ConnectionOverrides | undefined;
  current: boolean;
}

function connectionOverridesKey(meta: TableMeta | null | undefined) {
  return ["schema-meta", meta?.connection, { overrides: meta?.connectionId }] as const;
}

export function useConnectionOverrides(meta: TableMeta | null | undefined): ConnectionOverridesState {
  const { data, isStale } = useQuery<ConnectionOverrides>({
    queryKey: connectionOverridesKey(meta),
    queryFn: ({ signal }) => request<ConnectionOverrides>("/api/overrides", { params: { connectionId: meta!.connectionId }, signal }),
    enabled: !!meta,
  });
  const connectionId = meta?.connectionId ?? null;
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const fresh = !!data && !isStale;
  if (fresh && readyFor !== connectionId) setReadyFor(connectionId);
  return { overrides: data, current: fresh || (!!data && readyFor === connectionId) };
}

export function useTableOverrides(meta: TableMeta | null | undefined): TableOverrides {
  const { overrides: data, current } = useConnectionOverrides(meta);
  return useMemo(() => {
    if (!meta || !data) return { table: null, columns: [], patternTable: null, loaded: false, current: false };
    const { connectionId, schema, table } = meta;
    const patterns = data.tables.filter((o) => isPattern(o.schema));
    return {
      table: resolveTableOverride(data.tables, connectionId, schema, table.name),
      columns: resolveColumnOverrides(data.columns, connectionId, schema, table.name),
      patternTable: resolveTableOverride(patterns, connectionId, schema, table.name),
      loaded: true,
      current,
    };
  }, [data, current, meta]);
}

export function useColumnWidths(connectionId: string | undefined, schema: string | null, table: string) {
  const [tablePrefs, setTablePref, loaded] = useTablePrefs(connectionId, schema, table);
  const [sizing, setSizing] = useState<ColumnSizingState>({});

  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || !loaded) return;
    applied.current = true;
    const saved = tablePrefs.columnWidths;
    if (saved && typeof saved === "object") setSizing(saved as ColumnSizingState);
  }, [loaded]);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (debounceRef.current && clearTimeout(debounceRef.current)), []);

  function onSizingChange(updater: Updater<ColumnSizingState>) {
    setSizing((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => setTablePref("columnWidths", next), PERSIST_DEBOUNCE_MS);
      return next;
    });
  }

  return [sizing, onSizingChange] as const;
}

export function commentsKey({ connectionId, schema, table, pk }: CommentsParams) {
  return ["comments", connectionId, schema, table, JSON.stringify(pk)] as const;
}

export function fetchComments(params: CommentsParams, { signal }: { signal: AbortSignal }): Promise<RecordComment[]> {
  const { connectionId, schema, table, pk } = params;
  return request<RecordComment[]>("/api/comments", {
    params: { connectionId, schema, table, pk: JSON.stringify(pk) },
    signal,
  });
}

export function useComments(params: CommentsParams) {
  return useQuery({
    queryKey: commentsKey(params),
    queryFn: ({ signal }) => fetchComments(params, { signal }),
    enabled: Object.keys(params.pk).length > 0,
  });
}

useComments.invalidate = (qc: QueryClient, params: CommentsParams) => qc.invalidateQueries({ queryKey: commentsKey(params) });

export function useConnectionSchemas(connectionName: string | undefined) {
  const { connection: conn, isLoading: connLoading } = useConnection(connectionName);
  const needsFetch = !connLoading && (!conn || conn.hasSchemas);

  const query = useQuery<string[]>({
    queryKey: useConnectionSchemas.key(connectionName),
    queryFn: ({ signal }) =>
      request<string[]>(`/api/catalog/${encodeURIComponent(connectionName!)}/schemas`, {
        signal,
      }),
    enabled: !!connectionName && needsFetch,
    staleTime: 60 * 60_000,
  });

  if (conn && !conn.hasSchemas) {
    return { schemas: [], hasSchemas: false, showSchemaPicker: false, isLoading: false, error: null };
  }
  const schemas = query.data ?? [];
  return {
    schemas,
    hasSchemas: schemas.length > 0,
    showSchemaPicker: schemas.length > 1,
    isLoading: connLoading || query.isLoading,
    error: query.error as Error | null,
  };
}

export namespace useConnectionSchemas {
  export function key(connectionName?: string) {
    return connectionName ? ["connection-schemas", connectionName] : ["connection-schemas"];
  }

  export function invalidate(qc: QueryClient, connectionName?: string) {
    return qc.invalidateQueries({ queryKey: key(connectionName) });
  }
}

export function useFreshRow(
  connection: string,
  schema: string | null,
  table: string,
  pk: Record<string, unknown> | null,
  enabled: boolean,
) {
  return useQuery<Record<string, unknown>>({
    queryKey: ["row-editor-row", connection, schema, table, pk],
    queryFn: async () => {
      const body = await request<RowResponse>(
        dataApiUrl({
          connection,
          table,
          path: "row",
          schema,
          params: { pk: JSON.stringify(pk) },
        }),
      );
      return body.row;
    },
    enabled: enabled && !!pk,
    staleTime: 0,
    retry: false,
  });
}

function monthStart(y: number, m: number): string {
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, "0")}-01 00:00:00`;
}

export function useGroupedRows(args: GroupedRowsArgs) {
  const isKanban = args.viewType === "kanban";
  const isCalendar = args.viewType === "calendar";
  const groupField = isKanban ? args.groupBy : isCalendar ? args.dateField : undefined;
  const groupKind: "value" | "day" = isCalendar ? "day" : "value";
  const perGroup = isCalendar ? CALENDAR_PER_GROUP : config.DEFAULT_PAGE_SIZE;
  const maxGroups = isCalendar ? CALENDAR_MAX_GROUPS : KANBAN_MAX_GROUPS;

  const dateRange =
    isCalendar && args.dateField
      ? {
          column: args.dateField,
          gte: monthStart(args.calendarCursor.y, args.calendarCursor.m),
          lt: monthStart(args.calendarCursor.y, args.calendarCursor.m + 1),
        }
      : undefined;

  return useQuery<GroupedListResponse>({
    queryKey: [
      "grouped-rows",
      args.connection,
      args.schema,
      args.table,
      groupField,
      groupKind,
      perGroup,
      maxGroups,
      args.sort,
      args.sortDir,
      args.filters,
      args.combinator,
      dateRange,
      args.search,
    ],
    queryFn: async ({ signal }) => {
      const qs: RawQueryParams = {
        groupBy: groupField!,
        groupKind,
        perGroup: String(perGroup),
        maxGroups: String(maxGroups),
      };
      if (args.sort) {
        qs.sort = args.sort;
        qs.sortDir = args.sortDir ?? "asc";
      }
      if (args.filters.length) {
        qs.filters = JSON.stringify(args.filters);
        qs.combinator = args.combinator;
      }
      if (dateRange) {
        qs.dateRangeColumn = dateRange.column;
        qs.dateRangeGte = dateRange.gte;
        qs.dateRangeLt = dateRange.lt;
      }
      if (args.search) qs.search = args.search;
      return request<GroupedListResponse>(
        dataApiUrl({
          connection: args.connection,
          table: args.table,
          schema: args.schema,
          params: qs,
        }),
        { signal },
      );
    },
    placeholderData: keepPreviousData,
    enabled: args.enabled && !!groupField && (isKanban || isCalendar),
  });
}

export function rowHistoryKey({ connection, schema, table, pk }: RowHistoryParams) {
  return ["row-history", connection, schema, table, pk] as const;
}

export function fetchRowHistory(params: RowHistoryParams, { signal }: { signal: AbortSignal }): Promise<HistoryRow[]> {
  const { connection, schema, table, pk } = params;
  return request<RevisionsResponse>(dataApiUrl({ connection, table, schema, path: "history", params: { pk: JSON.stringify(pk) } }), {
    signal,
  }).then((r) => r.revisions);
}

export function useRowHistory(params: RowHistoryParams, enabled = true) {
  return useQuery({
    queryKey: rowHistoryKey(params),
    queryFn: ({ signal }) => fetchRowHistory(params, { signal }),
    enabled,
  });
}

useRowHistory.invalidate = (qc: QueryClient, params: RowHistoryParams) => qc.invalidateQueries({ queryKey: rowHistoryKey(params) });

export function useLiveUpdates({ connection, connectionId, schema, table, pk, enabled = true }: UseLiveUpdatesArgs): void {
  const qc = useQueryClient();
  const pkParam = pk && Object.keys(pk).length > 0 ? JSON.stringify(pk) : undefined;
  const visible = usePageVisible((isVisible) => {
    if (!isVisible || !enabled || !connectionId) return;
    invalidateRows(qc, { connection, schema, table });
    if (!pk) return;
    invalidateRecordEntry(qc, { connection, schema, table, pk });
    useRowHistory.invalidate(qc, { connection, schema, table, pk });
    useComments.invalidate(qc, { connectionId, schema, table, pk });
  }, HIDDEN_GRACE);

  useEffect(() => {
    if (!enabled || !connectionId || !visible) return;
    const controller = new AbortController();

    (async () => {
      const url = dataApiUrl({ connection, table, schema, path: "live" });
      for await (const event of request.sse<TableEvent>(url, {
        signal: controller.signal,
        ...(pkParam !== undefined && { params: { pk: pkParam } }),
      })) {
        if (event.type === "row") {
          invalidateRows(qc, { connection, schema, table });
          if (pk && event.pk && canonicalPkKey(event.pk) === canonicalPkKey(pk)) {
            invalidateRecordEntry(qc, { connection, schema, table, pk });
            useRowHistory.invalidate(qc, { connection, schema, table, pk });
          }
        } else if (event.type === "comment" && pk) {
          useComments.invalidate(qc, { connectionId, schema, table, pk });
        }
      }
    })();

    return () => controller.abort();
  }, [enabled, visible, connection, connectionId, schema, table, pkParam, qc]);
}

export function useResultRowClick(connection: string | undefined, result: QueryResult | null): ResultRowClick | undefined {
  const router = useRouter();
  const source = useMemo(() => (result ? resultSourceTable(result) : undefined), [result]);
  const { schemaMeta } = useSchemaMeta(connection, source?.schema);
  const tableInfo = schemaMeta?.tables.find((t) => t.name === source?.table);
  const name = useConnection(connection).connection?.name;

  const detailHrefFor = useMemo(() => {
    if (!name || !result || !source || !tableInfo) return undefined;
    return rowDetailHrefBuilder(name, source, tableInfo, result.columns);
  }, [name, result, source, tableInfo]);

  return useMemo(() => {
    if (!detailHrefFor) return undefined;
    return (row: Record<string, unknown>) => {
      const href = detailHrefFor(row);
      if (href) router.push(href);
    };
  }, [detailHrefFor, router]);
}

function savedViewsKey(connectionId: string | undefined, schema: string | null, table: string) {
  return ["views", connectionId, schema, table] as const;
}

export function useSavedViews(connectionId: string | undefined, schema: string | null, table: string) {
  return useQuery<SavedView[]>({
    queryKey: savedViewsKey(connectionId, schema, table),
    queryFn: () => request<SavedView[]>("/api/views", { params: { connectionId: connectionId!, schema, table } }),
    enabled: !!connectionId,
  });
}

useSavedViews.key = savedViewsKey;
useSavedViews.invalidate = (qc: QueryClient, connectionId: string | undefined, schema: string | null, table: string) =>
  qc.invalidateQueries({ queryKey: savedViewsKey(connectionId, schema, table) });

export function customSavedViews(all: SavedView[]): SavedView[] {
  return all.filter((v) => !v.config.builtIn);
}

export function builtInOverride(all: SavedView[], viewType: ViewType): SavedView | undefined {
  return all.find((v) => v.config.builtIn && v.config.viewType === viewType);
}

export function viewSettingsRow(all: SavedView[]): SavedView | undefined {
  return all.find((v) => v.config.builtIn && !v.config.viewType);
}

export function maxInlineViews(all: SavedView[]): number {
  return viewSettingsRow(all)?.config.maxInlineViews ?? DEFAULT_MAX_INLINE_VIEWS;
}

export function useSchemaParam(): string | null {
  return useSearchParams().get("schema") || null;
}

export interface TableLink extends TableTarget {
  view?: string | undefined;
}

export function tableHref(args: TableLink): string {
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}${search({ schema: args.schema, view: args.view })}`;
}

export function recordHref(args: RecordHrefArgs): string {
  const qs = search({ ...args.params, schema: args.schema });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record${qs}`;
}

export function recordEditHref(args: RecordHrefArgs): string {
  const qs = search({ ...args.params, schema: args.schema });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record/edit${qs}`;
}

export function recordNewHref(args: RecordNewHrefArgs): string {
  const qs = search({
    schema: args.schema,
    from: args.duplicateFromPk ? JSON.stringify(args.duplicateFromPk) : undefined,
    redirect: args.redirect,
  });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record/new${qs}`;
}

export function schemaHref(args: SchemaHrefArgs): string {
  const qs = search({ schema: args.schema }, args.search);
  const tab = args.tab ?? "columns";
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/schema/${tab}${args.edit ? "/edit" : ""}${qs}`;
}

function columnCompletions(table: CatalogTable): Completion[] {
  return table.columns.map((col) => ({ label: col.name, type: "property", detail: col.dataType }));
}

function tableNamespace(tables: CatalogTable[]): SQLNamespace {
  const entries: SQLNamespace = {};
  for (const table of tables) entries[table.name] = columnCompletions(table);
  return entries;
}

function flatTables(details: CatalogResponse[]): Record<string, Completion[]> {
  const flat: Record<string, Completion[]> = {};
  for (const detail of details) {
    for (const table of detail.tables) flat[table.name] = columnCompletions(table);
  }
  return flat;
}

function buildCompletionSchema(connections: string[], details: (CatalogResponse | undefined)[]): SqlCompletionSchema {
  const loaded = details.filter((d): d is CatalogResponse => !!d);
  if (loaded.length === 0) return {};
  const tables = flatTables(loaded);
  if (connections.length === 1) {
    const only = loaded[0]!;
    if (!only.schema) return { schema: tableNamespace(only.tables), tables };
    return { schema: { [only.schema]: tableNamespace(only.tables) }, defaultSchema: only.schema, tables };
  }
  const namespace: SQLNamespace = {};
  connections.forEach((connection, i) => {
    const detail = details[i];
    if (!detail) return;
    namespace[connection] = detail.schema ? { [detail.schema]: tableNamespace(detail.tables) } : tableNamespace(detail.tables);
  });
  return { schema: namespace, tables };
}

export function useSQLCompletionSchema(connections: string[]): SqlCompletionSchema {
  const scoped = connections.slice(0, Math.max(1, config.SQL_COMPLETION_MAX_CONNECTIONS));
  const results = useQueries({
    queries: scoped.map((connection) => ({
      queryKey: schemaMetaKey(connection, null),
      queryFn: ({ signal }: AbortOptions) => request<CatalogResponse>(`/api/catalog/${encodeURIComponent(connection)}`, { signal }),
      staleTime: config.SCHEMA_META_STALE_TIME,
    })),
  });

  const { byName } = useConnectionLookup(scoped);
  const names = scoped.map((connection) => byName.get(connection)?.name ?? connection);
  const key = names.map((name, i) => `${name}:${results[i]?.dataUpdatedAt ?? 0}`).join("|");
  const cache = useRef<CompletionCache>({ key: "", value: {} });
  if (cache.current.key !== key) {
    cache.current = {
      key,
      value: buildCompletionSchema(
        names,
        results.map((r) => r.data),
      ),
    };
  }
  return cache.current.value;
}
