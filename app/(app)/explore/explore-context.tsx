"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { createLocalStorage } from "@/hooks/localstorage";
import { useKey } from "@/hooks/use-key";
import { capped } from "@/lib/utils";

export const ALL_CONNECTIONS = "__all__";

const searchHistoryEntrySchema = z.object({
  type: z.literal("search"),
  text: z.string(),
  connFilter: z.string(),
});
const sqlHistoryEntrySchema = z.object({
  type: z.literal("sql"),
  text: z.string(),
  mode: z.enum(["single", "federated"]),
  connections: z.array(z.string()),
});
const historyEntrySchema = z.union([
  searchHistoryEntrySchema.extend({ ranAt: z.number() }),
  sqlHistoryEntrySchema.extend({ ranAt: z.number() }),
]);

export type SqlMode = z.infer<typeof sqlHistoryEntrySchema>["mode"];
export type SearchHistoryEntry = z.infer<typeof searchHistoryEntrySchema>;
export type SqlHistoryEntry = z.infer<typeof sqlHistoryEntrySchema>;
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

const HISTORY_KEY = "explore.history";
const HISTORY_LIMIT = 100;

const useHistoryStore = createLocalStorage(HISTORY_KEY, z.array(historyEntrySchema).max(HISTORY_LIMIT).default([]));

interface Pending<T> {
  data: T;
  nonce: number;
}

interface ExploreContextValue {
  history: HistoryEntry[];
  recordHistory: (entry: SearchHistoryEntry | SqlHistoryEntry) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  drawerTab: "history" | "saved";
  setDrawerTab: (tab: "history" | "saved") => void;
  openDrawer: (tab: "history" | "saved") => void;
  restoreEntry: (entry: HistoryEntry) => void;
  pendingRestoreSearch: Pending<SearchHistoryEntry> | null;
  pendingRestoreSql: Pending<SqlHistoryEntry> | null;
  consumeRestoreSearch: () => void;
  consumeRestoreSql: () => void;
}

const ExploreContext = createContext<ExploreContextValue | null>(null);

export function useExplore(): ExploreContextValue {
  const ctx = useContext(ExploreContext);
  if (!ctx) throw new Error("useExplore must be used within the /explore layout");
  return ctx;
}

export function useConsumeRestore<T extends SearchHistoryEntry | SqlHistoryEntry>(
  pending: Pending<T> | null,
  consume: () => void,
  apply: (data: T) => void,
) {
  useEffect(() => {
    if (!pending) return;
    apply(pending.data);
    consume();
  }, [pending?.nonce]);
}

export function ExploreProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [history, setHistory] = useHistoryStore();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"history" | "saved">("history");
  const openDrawer = (t: "history" | "saved") => {
    setDrawerTab(t);
    setDrawerOpen(true);
  };
  useKey("h", () => setDrawerOpen((o) => !o), { meta: true });

  const recordHistory = (entry: SearchHistoryEntry | SqlHistoryEntry) => {
    setHistory((prev) =>
      capped(
        [
          { ...entry, ranAt: Date.now() } as HistoryEntry,
          ...prev.filter((e) => !(e.type === entry.type && e.text === entry.text)),
        ],
        HISTORY_LIMIT,
      ),
    );
  };

  const [pendingRestoreSearch, setPendingRestoreSearch] = useState<Pending<SearchHistoryEntry> | null>(null);
  const [pendingRestoreSql, setPendingRestoreSql] = useState<Pending<SqlHistoryEntry> | null>(null);

  const restoreEntry = (entry: HistoryEntry) => {
    const nonce = Date.now();
    if (entry.type === "search") {
      setPendingRestoreSearch({ data: entry, nonce });
      router.push("/explore/search");
    } else {
      setPendingRestoreSql({ data: entry, nonce });
      router.push("/explore/sql");
    }
    setDrawerOpen(false);
  };

  return (
    <ExploreContext.Provider
      value={{
        history,
        recordHistory,
        drawerOpen,
        setDrawerOpen,
        drawerTab,
        setDrawerTab,
        openDrawer,
        restoreEntry,
        pendingRestoreSearch,
        pendingRestoreSql,
        consumeRestoreSearch: () => setPendingRestoreSearch(null),
        consumeRestoreSql: () => setPendingRestoreSql(null),
      }}
    >
      {children}
    </ExploreContext.Provider>
  );
}
