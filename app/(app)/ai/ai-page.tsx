"use client";

import { useEffect, useRef, useState } from "react";
import { History as HistoryIcon, RotateCcw } from "lucide-react";
import type { BlockSpec } from "@/lib/types";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { SaveDashboardDialog } from "@/app/(app)/save-dashboard-dialog";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { useConnections, useConnection } from "@/components/connections/use-connections";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { PreviewPane } from "@/app/(app)/ai/preview-pane";
import { TurnLog } from "@/app/(app)/ai/turn-log";
import { Composer } from "@/app/(app)/ai/composer";
import { SqlPreview } from "@/app/(app)/ai/sql-preview";
import { useAiConversation, type Turn } from "@/app/(app)/ai/use-ai-conversation";
import { useAiHistory, type AiHistoryEntry } from "@/app/(app)/ai/use-ai-history";

// Same per-connection localStorage-key convention as
// components/sidebar/index.tsx's loadedSchemasKey — client-only preference,
// no server-side concept of it.
function autoDetectRelationsKey(connection: string): string {
  return `lizard.ai.autoDetectRelations.${connection}`;
}

function HistoryList({ entries, onSelect }: { entries: AiHistoryEntry[]; onSelect: (entry: AiHistoryEntry) => void }) {
  if (entries.length === 0) {
    return (
      <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
        Nothing asked yet.
      </p>
    );
  }
  return (
    <div className="space-y-0.5">
      {entries.map((entry) => (
        <Button
          key={`${entry.question}|${entry.ranAt}`}
          variant="ghost"
          onClick={() => onSelect(entry)}
          className="w-full h-auto flex-col items-start justify-start text-left px-2 py-1.5 font-normal"
        >
          <div className="flex items-center gap-1.5 mb-0.5 w-full">
            <span
              className="text-[10.5px] font-semibold uppercase tracking-wider truncate"
              style={{ color: "var(--muted-foreground-faint)" }}
            >
              {entry.plan.target === "federated" ? `federated: ${entry.plan.connections.join(", ")}` : entry.plan.connections[0]}
            </span>
          </div>
          <div className="text-[12.5px] truncate w-full">{entry.question}</div>
        </Button>
      ))}
    </div>
  );
}

export function AiPage() {
  const [scope, setScope] = useState<string[]>([]);
  const [schemaScope, setSchemaScope] = useState<string[]>([]);
  // Off by default: normally a join needs a real FK or a declared virtual
  // FK. On, the model may also infer a join within a SINGLE connection from
  // column-naming convention when neither exists — never across
  // connections, where there's no way to verify a guessed relation (see
  // app/api/ai/prompts/query.ts's joinRule doc comment for the full reasoning).
  const [autoDetectRelations, setAutoDetectRelations] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [savingTurn, setSavingTurn] = useState<{ turn: Turn; view: BlockSpec["view"] } | null>(null);

  const { entries: history, record: recordHistory } = useAiHistory();
  const { turns, activeId, setActiveId, activeTurn, busy, ask, rerun, loadFromHistory, startNew, stop } =
    useAiConversation({ onSettled: recordHistory });

  // A scope is required, so seed it with one connection rather than leaving
  // the composer unusable until something is picked. The shared list, not a
  // one-row fetch of its own — that had its own query key and so paid a
  // round trip for a page the layout had already hydrated.
  const { data: firstConnection } = useConnections();
  const didDefaultScope = useRef(false);
  useEffect(() => {
    const first = firstConnection?.[0]?.name;
    if (!didDefaultScope.current && first) {
      didDefaultScope.current = true;
      setScope([first]);
    }
  }, [firstConnection]);

  const singleConnection = scope.length === 1 ? scope[0] : null;
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const singleConnectionEngine = singleConnectionInfo?.engine;
  useEffect(() => {
    setSchemaScope([]);
  }, [singleConnection]);

  // Restores the "guess relations" toggle per connection whenever the
  // single-connection scope changes (including the initial default above).
  useEffect(() => {
    if (!singleConnection) return;
    try {
      setAutoDetectRelations(localStorage.getItem(autoDetectRelationsKey(singleConnection)) === "1");
    } catch {
      /* ignore (private browsing, quota, etc.) */
    }
  }, [singleConnection]);

  const savingSpec: BlockSpec | null =
    savingTurn?.turn.plan && savingTurn.turn.result
      ? {
          title: savingTurn.turn.question,
          query: {
            target: savingTurn.turn.plan.target,
            connections: savingTurn.turn.plan.connections,
            sql: savingTurn.turn.plan.sql,
            dialect: savingTurn.turn.plan.dialect,
          },
          view: savingTurn.view,
          linkTo: null,
          cacheSeconds: null,
        }
      : null;

  const askOptions = {
    connections: scope,
    autoDetectRelations,
    schemas: schemaScope.length ? schemaScope : undefined,
  };

  return (
    <div className="h-full flex flex-col">
      {/* pt-4 + the breadcrumb's own mb-3 push the control row (History, New
          conversation — both right-aligned, same edge as the global ⌘K
          search trigger) below its bottom edge, matching the clearance every
          padded page already gets for free from SidebarInset's p-4 — this
          page opts out of that padding for its full-bleed layout, so the
          header has to make its own room instead. */}
      <div className="shrink-0 border-b px-4 pt-4 pb-2.5" style={{ borderColor: "var(--border)" }}>
        <Breadcrumbs className="mb-3" items={[{ label: "Home", link: "/" }, { label: "Ask AI" }]} />
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[15px] font-semibold shrink-0">Ask AI</h1>
          <div className="min-w-56 max-w-xs">
            <ConnectionScopePicker value={scope} onChange={setScope} />
          </div>
          {singleConnection && singleConnectionEngine === "postgres" && (
            <SchemaScopePicker connectionName={singleConnection} value={schemaScope} onChange={setSchemaScope} className="min-w-48" />
          )}
          <span className="flex-1" />
          <Button variant="secondary" size="sm" className="gap-1.5" onClick={startNew} disabled={turns.length === 0}>
            <RotateCcw className="size-3.5" />
            New conversation
          </Button>
          <Button variant="secondary" size="sm" className="gap-1.5" onClick={() => setDrawerOpen(true)}>
            <HistoryIcon className="size-3.5" />
            History
          </Button>
        </div>
      </div>

      <PreviewPane
        key={activeTurn?.id ?? "empty"}
        turn={activeTurn}
        onExample={(q) => ask(q, askOptions)}
        onSave={(turn, view) => setSavingTurn({ turn, view })}
        onStop={stop}
      />

      <TurnLog turns={turns} activeId={activeId} onSelect={setActiveId} />

      {activeTurn?.plan && (
        <div className="shrink-0 px-3 pt-2">
          <SqlPreview
            key={activeTurn.id}
            plan={activeTurn.plan}
            running={activeTurn.running}
            onRun={(sql) => rerun(activeTurn.id, sql)}
            onStop={stop}
          />
        </div>
      )}

      <Composer
        disabled={scope.length === 0}
        busy={busy}
        onAsk={(q) => ask(q, askOptions)}
        onStop={stop}
        onNewConversation={startNew}
        showAutoDetectRelations={!!singleConnection}
        autoDetectRelations={autoDetectRelations}
        onAutoDetectRelationsChange={(checked) => {
          setAutoDetectRelations(checked);
          if (!singleConnection) return;
          try {
            localStorage.setItem(autoDetectRelationsKey(singleConnection), checked ? "1" : "0");
          } catch {
            /* ignore (private browsing, quota, etc.) */
          }
        }}
      />

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent className="flex flex-col">
          <SheetHeader>
            <SheetTitle>History</SheetTitle>
            <SheetDescription>
              Past questions — picking one re-runs its query directly, without asking the model again.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-4 pb-4">
            <HistoryList
              entries={history}
              onSelect={(entry) => {
                loadFromHistory(entry);
                setDrawerOpen(false);
              }}
            />
          </div>
        </SheetContent>
      </Sheet>

      <SaveDashboardDialog
        open={!!savingTurn}
        onOpenChange={(open) => !open && setSavingTurn(null)}
        defaultName={savingTurn?.turn.question.slice(0, 60) ?? ""}
        spec={savingSpec}
      />
    </div>
  );
}
