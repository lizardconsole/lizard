"use client";

import type { ChildrenProps } from "@/lib/types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NUL } from "@/lib/utils";
import { History as HistoryIcon, LayoutDashboard, Search, Terminal } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { SavedDashboardsPanel } from "./saved-dashboards-panel";
import { ExploreProvider, useExplore, type HistoryEntry, ALL_CONNECTIONS } from "./explore-context";

interface HistoryListProps {
  history: HistoryEntry[];
  onSelect(entry: HistoryEntry): void;
}

function HistoryList({ history, onSelect }: HistoryListProps) {
  if (history.length === 0) {
    return (
      <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
        Nothing run yet.
      </p>
    );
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
            <span
              className="text-[10.5px] font-semibold uppercase tracking-wider truncate"
              style={{ color: "var(--muted-foreground-faint)" }}
            >
              {entry.type === "search"
                ? entry.connFilter === ALL_CONNECTIONS
                  ? "all connections"
                  : entry.connFilter
                : entry.mode === "federated"
                  ? `federated: ${entry.connections.join(", ")}`
                  : entry.mode === "mongo"
                    ? `mongo: ${entry.connections[0]}`
                    : entry.connections[0]}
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
  const { history, drawerOpen, setDrawerOpen, drawerTab, setDrawerTab, openDrawer, restoreEntry } = useExplore();

  const activeTab = pathname.startsWith("/explore/sql") ? "sql" : pathname.startsWith("/explore/search") ? "search" : "";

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
          <Button variant="secondary" size="sm" className="gap-1.5 shrink-0" onClick={() => openDrawer("history")}>
            <HistoryIcon className="size-3.5" />
            History
            <span className="text-[10px]" style={{ color: "var(--muted-foreground-faint)" }}>
              ⌘H
            </span>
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
          <Tabs
            value={drawerTab}
            onValueChange={(v) => setDrawerTab(v as "history" | "saved")}
            className="flex-1 min-h-0 flex flex-col px-4"
          >
            <TabsList className="mb-2 self-start">
              <TabsTrigger value="history">
                <HistoryIcon className="size-3.5" /> History
              </TabsTrigger>
              <TabsTrigger value="saved">
                <LayoutDashboard className="size-3.5" /> Saved dashboards
              </TabsTrigger>
            </TabsList>
            <TabsContent value="history" className="min-h-0 overflow-y-auto scrollbar-thin pb-4">
              <HistoryList history={history} onSelect={restoreEntry} />
            </TabsContent>
            <TabsContent value="saved" className="min-h-0 overflow-y-auto scrollbar-thin pb-4">
              <SavedDashboardsPanel />
            </TabsContent>
          </Tabs>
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
