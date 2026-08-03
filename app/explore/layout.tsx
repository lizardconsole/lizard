"use client";

// Shared chrome for every /explore tab: breadcrumbs/title, the tab nav
// itself (a real route per tab now — /explore, /explore/sql, /explore/ai,
// /explore/saved — instead of client-only `?tab=` state, so reload/back/
// forward/bookmark all work), and the History drawer. ExploreProvider lives
// here so it survives navigating between tabs (a layout doesn't remount when
// only its child route changes).
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { History as HistoryIcon } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useAiEnabled } from "@/components/use-ai-enabled";
import { SavedDashboardsPanel } from "@/app/explore/ai/ai-tab";
import { ExploreProvider, useExplore, type HistoryEntry, ALL_CONNECTIONS } from "@/app/explore/explore-context";

function HistoryList({ history, onSelect }: { history: HistoryEntry[]; onSelect: (entry: HistoryEntry) => void }) {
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
          key={`${entry.type}|${entry.text}`}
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
                  : entry.connections[0]}
            </span>
          </div>
          <div className="code text-[12px] truncate">{entry.text}</div>
        </button>
      ))}
    </div>
  );
}

function ExploreChrome({ children }: { children: ReactNode }) {
  const aiEnabled = useAiEnabled();
  const pathname = usePathname();
  const { history, drawerOpen, setDrawerOpen, drawerTab, setDrawerTab, openDrawer, restoreEntry } = useExplore();

  const activeTab = pathname.startsWith("/explore/sql")
    ? "sql"
    : pathname.startsWith("/explore/ai")
      ? "ai"
      : pathname.startsWith("/explore/saved")
        ? "saved"
        : "search";

  return (
    <div>
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Explore" }]} />
      <h1 className="text-xl font-semibold mb-4">Explore</h1>

      <Tabs value={activeTab}>
        <div className="flex items-center gap-3 mb-4">
          <TabsList>
            <TabsTrigger value="search" nativeButton={false} render={<Link href="/explore" />}>
              Search
            </TabsTrigger>
            <TabsTrigger value="sql" nativeButton={false} render={<Link href="/explore/sql" />}>
              SQL query
            </TabsTrigger>
            {aiEnabled && (
              <TabsTrigger value="ai" nativeButton={false} render={<Link href="/explore/ai" />}>
                Ask AI
              </TabsTrigger>
            )}
            <TabsTrigger value="saved" nativeButton={false} render={<Link href="/explore/saved" />}>
              Saved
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
              <TabsTrigger value="history">History</TabsTrigger>
              <TabsTrigger value="saved">Saved dashboards</TabsTrigger>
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

export default function ExploreLayout({ children }: { children: ReactNode }) {
  return (
    <ExploreProvider>
      <ExploreChrome>{children}</ExploreChrome>
    </ExploreProvider>
  );
}
