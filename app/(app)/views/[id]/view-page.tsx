"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Lock, Pencil, RefreshCw, Settings2, Users } from "lucide-react";
import type { QueryResult } from "@/lib/types";
import { EMPTY_ARRAY, EMPTY_OBJECT } from "@/lib/empty";
import type { FilterSet } from "@/lib/data/filters";
import type { ViewSort } from "@/lib/data/view-query";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { useAuth, canManage } from "@/components/auth-context";
import { useExploreView } from "@/components/use-explore-views";
import { useGridState } from "@/components/browse/use-grid-state";
import { TableSearchBar } from "@/components/browse/table-search-bar";
import { DataGrid } from "@/components/browse/data-grid";
import { RowDetailDialog } from "@/components/charts/result-grid";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { ExportDialog } from "@/components/export-dialog";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Pagination } from "@/components/pagination";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ViewPinButton } from "../view-pin-button";
import { resultColumnMeta } from "./result-column-meta";

const PAGE_SIZE = 50;

interface ViewPageProps {
  id: string;
}

export function ViewPage({ id }: ViewPageProps) {
  const { data: view, error } = useExploreView(id);
  const { user, isAdmin } = useAuth();
  const grid = useGridState(`explore-view:${id}`);
  const { page, sort, sortDir, filterSet, filterOpen, search, setPage, setSort, setSortDir, setFilterSet, setFilterOpen, setSearch } = grid;
  const [exporting, setExporting] = useState(false);
  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(null);

  const viewSort = useMemo<ViewSort | null>(() => (sort ? { column: sort, dir: sortDir } : null), [sort, sortDir]);
  const state = { filters: filterSet, search, sort: viewSort };

  const toggleSort = useCallback(
    (column: string) => {
      setPage(0);
      if (sort !== column) {
        setSort(column);
        setSortDir("asc");
      } else if (sortDir === "asc") {
        setSortDir("desc");
      } else {
        setSort(undefined);
        setSortDir("asc");
      }
    },
    [sort, sortDir, setPage, setSort, setSortDir],
  );
  const onFilterChange = useCallback(
    (next: FilterSet) => {
      setPage(0);
      setFilterSet(next);
    },
    [setPage, setFilterSet],
  );
  const onSearchChange = useCallback(
    (next: string) => {
      setPage(0);
      setSearch(next);
    },
    [setPage, setSearch],
  );

  const {
    data: result,
    error: rowsError,
    isLoading,
    isFetching,
    refetch,
  } = useQuery<QueryResult>({
    queryKey: ["explore-view-rows", id, view?.updatedAt, state],
    queryFn: ({ signal }) => request.post<QueryResult>(`/api/explore/views/${id}/rows`, { state }, { signal }),
    enabled: !!view,
    placeholderData: keepPreviousData,
  });

  const columns = result?.columns ?? EMPTY_ARRAY;
  const columnMeta = useMemo(() => resultColumnMeta(columns), [columns]);
  const pageRows = useMemo(() => result?.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) ?? [], [result, page]);

  if (error)
    return (
      <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
        {error.message}
      </p>
    );
  if (!view) return <Skeleton className="h-40 rounded-lg" />;

  const Visibility = view.shared ? Users : Lock;
  const owner = canManage(user, isAdmin, view.ownerId);
  const total = result?.rowCount ?? 0;
  const isTable = view.spec.view.kind === "table";

  return (
    <div className="space-y-3">
      <Breadcrumbs items={[{ label: "Home", link: "/" }, { label: "Views", link: "/views" }, { label: view.name }]} />
      <div className="flex items-center gap-1.5 flex-wrap">
        <h1 className="text-lg font-semibold truncate">{view.name}</h1>
        <Visibility
          className="size-3.5 shrink-0"
          style={{ color: "var(--muted-foreground-faint)" }}
          aria-label={view.shared ? "Shared" : "Private"}
        />
        <ViewPinButton view={view} />
        <span className="flex-1" />
        <ButtonGroup className="print:hidden">
          <Button size="sm" variant="secondary" title="Refresh" aria-label="Refresh" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={isFetching ? "size-3.5 animate-spin" : "size-3.5"} />
          </Button>
          {config.features.export && (
            <Button size="sm" variant="secondary" onClick={() => setExporting(true)} disabled={!result}>
              <Download className="size-3.5" /> Export
            </Button>
          )}
          {owner && (
            <Button size="sm" variant="secondary" nativeButton={false} render={<Link href={`/explore/sql?view=${view.id}`} />}>
              <Pencil className="size-3.5" /> Edit query
            </Button>
          )}
          {owner && (
            <Button
              size="sm"
              variant="secondary"
              title="View settings"
              aria-label="View settings"
              nativeButton={false}
              render={<Link href={`/views/${view.id}/settings`} />}
            >
              <Settings2 className="size-3.5" />
            </Button>
          )}
        </ButtonGroup>
      </div>
      {view.tags.length > 0 && (
        <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          {view.tags.join(" · ")}
        </p>
      )}

      <div className="print:hidden">
        <TableSearchBar
          columns={columnMeta}
          target={{ connection: view.spec.query.connections[0] ?? "", schema: undefined, table: view.name }}
          indexedColumns={[]}
          filterSet={filterSet}
          onFilterChange={onFilterChange}
          filterOpen={filterOpen}
          onFilterOpenChange={setFilterOpen}
          search={search}
          onSearchChange={onSearchChange}
          isLoading={isFetching}
          searchPlaceholder={`Search ${columns.length} column${columns.length === 1 ? "" : "s"}…`}
        />
      </div>

      {rowsError && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {rowsError.message}
        </p>
      )}

      {isTable ? (
        <>
          <DataGrid
            columns={columnMeta}
            rows={pageRows}
            fkLabels={EMPTY_OBJECT}
            isLoading={isLoading}
            isFetching={isFetching}
            sort={sort}
            sortDir={sortDir}
            onToggleSort={toggleSort}
            onRowClick={setDetailRow}
            rowClickable
            viewHref={undefined}
            editHref={undefined}
            onSelectionChange={undefined}
          />
          {result && (
            <Pagination.Simple
              page={page}
              hasMore={(page + 1) * PAGE_SIZE < total}
              onChange={setPage}
              total={total}
              pageSize={PAGE_SIZE}
              suffix={
                <>
                  {" "}
                  · {total.toLocaleString()} rows{result.truncated && " (truncated at cap)"}
                </>
              }
            />
          )}
        </>
      ) : (
        <Card>
          <CardContent className="p-4">
            {!result ? (
              <Skeleton className="h-[60vh] rounded-lg" />
            ) : (
              <div className="h-[65vh] min-h-85 flex flex-col">
                <BlockRenderer spec={view.spec} result={result} height="100%" />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <RowDetailDialog row={detailRow} onClose={() => setDetailRow(null)} />
      {exporting && result && (
        <ExportDialog source={{ kind: "result", result, filename: `${view.name}.csv` }} onClose={() => setExporting(false)} />
      )}
    </div>
  );
}
