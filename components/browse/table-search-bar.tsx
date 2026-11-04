"use client";

import { useState } from "react";
import { Search, X, Loader2, Filter } from "lucide-react";
import type { ColumnMeta } from "./use-table-meta";
import type { FilterSet } from "@/lib/data/filters";
import { isComplete } from "@/lib/data/filters";
import { FilterPanel } from "./filter-builder";
import type { TableTarget } from "./use-schema-param";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

interface Props {
  columns: ColumnMeta[];
  target: TableTarget;
  indexedColumns: string[];
  filterSet: FilterSet;
  onFilterChange(set: FilterSet): void;
  filterOpen: boolean;
  onFilterOpenChange(open: boolean): void;
  search: string;
  onSearchChange(committed: string): void;
  isLoading?: boolean;
  displayColumn?: string | null;
  searchPlaceholder?: string;
}

export function TableSearchBar({
  columns,
  target,
  indexedColumns,
  filterSet,
  onFilterChange,
  filterOpen,
  onFilterOpenChange,
  search,
  onSearchChange,
  isLoading = false,
  displayColumn,
  searchPlaceholder,
}: Props) {
  const [searchInput, setSearchInput] = useState(search);

  const indexedColSet = new Set(indexedColumns);
  const searchableColCount = searchPlaceholder ? columns.length : columns.filter((c) => indexedColSet.has(c.col.name)).length;
  const activeCount = filterSet.conditions.filter(isComplete).length;

  const commit = () => onSearchChange(searchInput);
  const clear = () => {
    setSearchInput("");
    onSearchChange("");
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          className="shrink-0"

          style={activeCount ? { color: "var(--primary)", borderColor: "var(--primary)" } : {}}
          onClick={() => onFilterOpenChange(!filterOpen)}
        >
          <Filter /> Filter
          {activeCount > 0 && (
            <span className="ml-1 tag" style={{ fontSize: 10, color: "var(--primary)" }}>
              {activeCount}
            </span>
          )}
          <span style={{ color: "var(--muted-foreground-faint)", fontSize: 10 }}>{filterOpen ? "▲" : "▼"}</span>
        </Button>

        <div className="flex flex-1">
          <InputGroup className="rounded-r-none">
            <InputGroupAddon align="inline-start">
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              placeholder={
                searchPlaceholder ??
                (searchableColCount === 0
                  ? "No indexed columns to search"
                  : `Search ${searchableColCount} indexed column${searchableColCount !== 1 ? "s" : ""}…`)
              }
              disabled={searchableColCount === 0}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && commit()}
            />
            {searchInput && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" title="Clear search" aria-label="Clear search" onClick={clear}>
                  <X />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>

          <Button
            className="rounded-l-none border-l-0"
            disabled={searchableColCount === 0 || isLoading}
            title="Search (Enter)"
            onClick={commit}
          >
            {isLoading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
          </Button>
        </div>
      </div>

      {filterOpen && (
        <FilterPanel
          columns={columns}
          target={target}
          indexedColumns={indexedColumns}
          value={filterSet}
          onChange={onFilterChange}
          onClose={() => onFilterOpenChange(false)}
          displayColumn={displayColumn}
        />
      )}
    </div>
  );
}
