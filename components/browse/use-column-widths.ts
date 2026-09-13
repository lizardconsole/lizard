"use client";

import { useEffect, useRef, useState } from "react";
import type { ColumnSizingState, Updater } from "@tanstack/react-table";
import { useTablePrefs } from "./use-table-prefs";

const PERSIST_DEBOUNCE_MS = 500;

export function useColumnWidths(connectionId: string | undefined, schema: string | undefined, table: string) {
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
