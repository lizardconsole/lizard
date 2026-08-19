"use client";

// Shared state across /explore's nested route tabs (search/sql) — lives in
// the layout (which persists across sibling-route navigation) so it survives
// switching tabs, unlike page-local state. Saved-query replay does NOT go
// through here — /explore/sql/[savedQueryId] fetches-and-runs by id itself,
// which is what makes reload/bookmark/back actually work; this context is
// only for restoring a client-only History entry (plain localStorage, no
// stable id/URL of its own to navigate to). Ask AI has its own, separate
// conversation persistence — see app/(app)/ai/ai-conversations-store.ts —
// since it now lives outside this provider entirely, with real per-
// conversation URLs (app/(app)/ai/[conversationId]/page.tsx).
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

export const ALL_CONNECTIONS = "__all__";

export type SqlMode = "single" | "federated";

export interface SearchHistoryEntry {
  type: "search";
  text: string;
  connFilter: string;
}
export interface SqlHistoryEntry {
  type: "sql";
  text: string;
  mode: SqlMode;
  connections: string[];
}
export type HistoryEntry = (SearchHistoryEntry | SqlHistoryEntry) & { ranAt: number };

const HISTORY_KEY = "lizard.explore.history";
const HISTORY_LIMIT = 100;

function loadHistory(): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function saveHistory(entries: HistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
  } catch {
    /* ignore */
  }
}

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
  // Navigates to the right tab and queues the entry for that tab to pick up
  // on mount — see useConsumeRestore below.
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

// Applies a pending History restore (if any) to local tab state exactly
// once, then clears it — for SearchTab/SqlTab to call with their own setters.
export function useConsumeRestore<T extends SearchHistoryEntry | SqlHistoryEntry>(
  pending: Pending<T> | null,
  consume: () => void,
  apply: (data: T) => void,
) {
  useEffect(() => {
    if (!pending) return;
    apply(pending.data);
    consume();
    // nonce alone identifies a restore event — `apply`/`consume` are stable
    // enough in practice (defined once per mount) not to need listing here,
    // and re-running this on their identity changing would risk re-applying.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.nonce]);
}

export function ExploreProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  useEffect(() => setHistory(loadHistory()), []);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"history" | "saved">("history");
  const openDrawer = (t: "history" | "saved") => {
    setDrawerTab(t);
    setDrawerOpen(true);
  };
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "h") {
        e.preventDefault();
        setDrawerOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // The persist happens beside setState, not inside the updater. A state
  // updater has to be pure — React may run it during render, and twice under
  // Strict Mode — so a localStorage write in there fires at arbitrary moments
  // and more than once per change. Called from a submit handler, so reading
  // `history` directly is safe.
  const recordHistory = (entry: SearchHistoryEntry | SqlHistoryEntry) => {
    const next = [
      { ...entry, ranAt: Date.now() } as HistoryEntry,
      ...history.filter((e) => !(e.type === entry.type && e.text === entry.text)),
    ].slice(0, HISTORY_LIMIT);
    setHistory(next);
    saveHistory(next);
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
