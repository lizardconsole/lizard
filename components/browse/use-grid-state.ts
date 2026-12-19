"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FilterSet } from "@/lib/data/filters";

export type SortDirection = "asc" | "desc";

export interface GridState {
  page: number;
  sort: string | undefined;
  sortDir: SortDirection;
  filterSet: FilterSet;
  filterOpen: boolean;
  search: string;
}

function defaultGridState(): GridState {
  return {
    page: 0,
    sort: undefined,
    sortDir: "asc",
    filterSet: { combinator: "and", conditions: [] },
    filterOpen: false,
    search: "",
  };
}

const cache = new Map<string, GridState>();

type Updater<T> = T | ((prev: T) => T);

export function useGridState(key: string) {
  const [state, setState] = useState<GridState>(() => cache.get(key) ?? defaultGridState());
  const lastKey = useRef(key);

  useEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    setState(cache.get(key) ?? defaultGridState());
  }, [key]);

  useEffect(() => {
    cache.set(key, state);
  }, [key, state]);

  const setters = useMemo(() => {
    function makeSetter<K extends keyof GridState>(field: K) {
      return (value: Updater<GridState[K]>) => {
        setState((s) => ({
          ...s,
          [field]: typeof value === "function" ? (value as (prev: GridState[K]) => GridState[K])(s[field]) : value,
        }));
      };
    }
    return {
      setPage: makeSetter("page"),
      setSort: makeSetter("sort"),
      setSortDir: makeSetter("sortDir"),
      setFilterSet: makeSetter("filterSet"),
      setFilterOpen: makeSetter("filterOpen"),
      setSearch: makeSetter("search"),
    };
  }, []);

  return { ...state, ...setters };
}

export namespace useGridState {
  export function seed(key: string, state: Partial<GridState>): void {
    cache.set(key, { ...defaultGridState(), ...state });
  }
}
