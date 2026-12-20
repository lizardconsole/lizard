"use client";

import type { ChildrenProps } from "@/lib/types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NUL } from "@/lib/utils";
import { History as HistoryIcon, Search, Terminal } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { useConnectionLookup } from "@/components/connections/hooks";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { ExploreProvider, useExplore, type HistoryEntry, ALL_CONNECTIONS } from "./explore-context";

interface HistoryListProps {
  history: HistoryEntry[];
  onSelect(entry: HistoryEntry): void;
}

function HistoryList({ history, onSelect }: HistoryListProps) {
  const { byName } = useConnectionLookup([...new Set(history.flatMap((entry) => (entry.type === "sql" ? entry.connections : [])))]);
  const label = (id: string | undefined) => (id ? (byName.get(id)?.label ?? id) : "");
  if (history.length === 0) {
    return <p className="text-[12.5px] py-6 text-center text-muted-foreground-faint">Nothing run yet.</p>;
  }
  return (
    <div className="space-y-0.5">
      {history.map((entry) => (
        <button
          key={[entry.type, entry.text].join(NUL)}
          onClick={() => onSelect(entry)}
          className="w-full text-left rounded-md px-2 py-1.5 hoverable"
        >
          <div className="flex items-center gap-1.5 mb-0.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider truncate text-muted-foreground-faint">
              {entry.type === "search"
                ? entry.connFilter === ALL_CONNECTIONS
                  ? "all connections"
                  : entry.connFilter
                : entry.mode === "federated"
                  ? `federated: ${entry.connections.map(label).join(", ")}`
                  : entry.mode === "mongo"
                    ? `mongo: ${label(entry.connections[0])}`
                    : label(entry.connections[0])}
            </span>
          </div>
          <div className="code text-[12px] truncate">{entry.text}</div>
        </button>
      ))}
    </div>
  );
}

function ExploreChrome({ children }: ChildrenProps) {
  const pathname = usePathname();
  const { history, drawerOpen, setDrawerOpen, restoreEntry } = useExplore();

  const activeTab = ["sql", "search"].find((tab) => pathname.startsWith(`/explore/${tab}`)) ?? "";

  return (
    <div>
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Explore" }]} />
      <Tabs value={activeTab}>
        <div className="flex items-center gap-3 mb-4">
          <TabsList>
            <TabsTrigger value="sql" nativeButton={false} render={<Link href="/explore/sql" />}>
              <Terminal className="size-3.5" /> SQL query
            </TabsTrigger>
            <TabsTrigger value="search" nativeButton={false} render={<Link href="/explore/search" />}>
              <Search className="size-3.5" /> Search
            </TabsTrigger>
          </TabsList>
          <span className="flex-1" />
          <Button variant="secondary" size="sm" className="gap-1.5 shrink-0" onClick={() => setDrawerOpen(true)}>
            <HistoryIcon className="size-3.5" />
            History
            <span className="text-[10px] text-muted-foreground-faint">⌘H</span>
          </Button>
        </div>
      </Tabs>

      {children}

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent className="flex flex-col">
          <SheetHeader>
            <SheetTitle>History</SheetTitle>
            <SheetDescription>Past searches and queries you&apos;ve run.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-4 pb-4">
            <HistoryList history={history} onSelect={restoreEntry} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default function ExploreLayout({ children }: ChildrenProps) {
  return (
    <ExploreProvider>
      <ExploreChrome>{children}</ExploreChrome>
    </ExploreProvider>
  );
}
