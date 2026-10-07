"use client";

import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { useTableMeta } from "./use-table-meta";
import { dataApiUrl } from "./data-api";
import type { ColumnTarget } from "./use-schema-param";
import type { RawQueryParams } from "@/lib/query-string";
import { DataGrid } from "./data-grid";
import { TableSearchBar } from "./table-search-bar";
import type { FilterSet } from "@/lib/data/filters";
import type { RowListResponse } from "@/lib/types";
import { Pagination } from "@/components/pagination";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";

const NO_INDEXED_COLUMNS: string[] = [];

interface ReferencePickerModalProps {
  target: ColumnTarget;
  title: string;
  onPick(value: string, label: string | null): void;
  onClose(): void;
}

export function ReferencePickerModal({ target, title, onPick, onClose }: ReferencePickerModalProps) {
  const { meta } = useTableMeta(target.connection, target.schema, target.table);

  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [filterSet, setFilterSet] = useState<FilterSet>({
    combinator: "and",
    conditions: [],
  });
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState("");
  const pageSize = 25;

  function listParams(): RawQueryParams {
    const params: RawQueryParams = { page: String(page), pageSize: String(pageSize) };
    if (sort) {
      params.sort = sort;
      params.sortDir = sortDir;
    }
    if (filterSet.conditions.length) {
      params.filters = JSON.stringify(filterSet.conditions);
      params.combinator = filterSet.combinator;
    }
    if (search) params.search = search;
    return params;
  }

  const { data, isLoading, isFetching } = useQuery<RowListResponse>({
    queryKey: ["refpick", target.connection, target.schema, target.table, page, sort, sortDir, filterSet, search],
    queryFn: () =>
      request<RowListResponse>(
        dataApiUrl({ connection: target.connection, table: target.table, schema: target.schema, params: listParams() }),
      ),
    placeholderData: keepPreviousData,
    enabled: !!meta,
  });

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

  const select = (row: Record<string, unknown>) => {
    const value = row[target.column];
    if (value == null) return;
    const label = meta?.displayColumn ? ((row[meta.displayColumn] as string) ?? null) : null;
    onPick(String(value), label != null ? String(label) : null);
    onClose();
  };

  const visibleCols = meta?.columns.filter((c) => !c.hidden && !c.hiddenInGrid) ?? [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton className="w-260 max-w-[95vw] sm:max-w-[95vw] max-h-[88vh] flex flex-col p-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            Pick {title}
            <span className="tag code">
              {target.connection} · {[target.schema, target.table].filter(Boolean).join(".")}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="mb-3">
          <TableSearchBar
            columns={visibleCols}
            target={{ connection: target.connection, schema: target.schema, table: target.table }}
            indexedColumns={meta?.table.indexedColumns ?? NO_INDEXED_COLUMNS}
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
            isLoading={isFetching}
          />
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          {meta ? (
            <DataGrid
              editHref={undefined}
              viewHref={undefined}
              onSelectionChange={undefined}
              columns={visibleCols}
              rows={data?.rows ?? []}
              fkLabels={data?.fkLabels ?? {}}
              sort={sort}
              sortDir={sortDir}
              onToggleSort={toggleSort}
              rowClickable
              onRowClick={select}
              maxHeight="calc(88vh - 220px)"
            />
          ) : (
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              Loading…
            </p>
          )}
          {isLoading && (
            <p className="px-1 py-2 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Loading…
            </p>
          )}
        </div>

        <Pagination.Simple
          page={page}
          hasMore={!!data?.hasMore}
          onChange={(p) => setPage(p)}
          total={data?.total}
          suffix={data?.total != null && <> · {data.total.toLocaleString()} rows</>}
          className="mt-3"
        >
          <span style={{ color: "var(--muted-foreground-faint)" }}>Click a row to select it</span>
        </Pagination.Simple>
      </DialogContent>
    </Dialog>
  );
}
