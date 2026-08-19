"use client";

// Owns everything that must survive the /ai -> /ai/<id> navigation, and
// renders the toolbar + composer that depend on it — a Next.js layout is
// guaranteed not to remount across navigation within its own segment,
// unlike a page. conversationId comes from useParams() here (not a page
// prop), so this stays correct regardless of what the page below does.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { History as HistoryIcon, RotateCcw } from "lucide-react";
import { usePref, useConnPref } from "@/hooks/use-pref";
import { useConnections, useConnection } from "@/components/connections/use-connections";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ConnectionScopeChips } from "@/components/connections/connection-scope-chips";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { SCOPE_PREF_KEY } from "./ai-pref-keys";
import { TurnLog } from "./turn-log";
import { Composer } from "./composer";
import { ConversationList } from "./conversation-list";
import { useAiConversation, type Turn } from "./use-ai-conversation";
import { listConversations, type ConversationSummary } from "./ai-conversations-store";

interface AiConversationContextValue {
  activeTurn: Turn | undefined;
  ask: (question: string) => void;
  rerun: (id: number, sql: string) => Promise<void>;
  stop: () => void;
}

const AiConversationContext = createContext<AiConversationContextValue | null>(null);

export function useAiConversationContext(): AiConversationContextValue {
  const ctx = useContext(AiConversationContext);
  if (!ctx) throw new Error("useAiConversationContext must be used within the /ai layout");
  return ctx;
}

export function AiConversationProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const params = useParams<{ conversation?: string }>();
  const conversationId = params.conversation ?? null;

  const [scope, setScope] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [schemaScope, setSchemaScope] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);

  useEffect(() => {
    if (drawerOpen) setConversations(listConversations());
  }, [drawerOpen]);

  const { turns, activeId, setActiveId, activeTurn, busy, ask, rerun, startNew, stop, restoredScope } =
    useAiConversation({
      conversationId,
      scope,
      schemaScope,
      onConversationId: (id) => router.replace(`/ai/${id}`),
    });

  useEffect(() => {
    if (!restoredScope) return;
    setScope(restoredScope.scope);
    setSchemaScope(restoredScope.schemaScope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoredScope]);

  const { data: firstConnection } = useConnections();
  const didDefaultScope = useRef(scope.length > 0);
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

  const [autoDetectRelations, setAutoDetectRelations] = useConnPref<boolean>(
    singleConnection ?? "",
    "autoDetectRelations",
    false,
    { enabled: !!singleConnection },
  );

  const askOptions = {
    connections: scope,
    autoDetectRelations,
    schemas: schemaScope.length ? schemaScope : undefined,
  };

  const questionHistory = [...turns].reverse().map((t) => t.question);

  return (
    <AiConversationContext.Provider
      value={{
        activeTurn,
        ask: (question) => ask(question, askOptions),
        rerun,
        stop,
      }}
    >
      <div className="h-full flex flex-col">
        <div className="shrink-0 border-b px-4 pt-4 pb-3" style={{ borderColor: "var(--border)" }}>
          <Breadcrumbs className="mb-3" items={[{ label: "Home", link: "/" }, { label: "Ask AI" }]} />
          <h1 className="text-[15px] font-semibold mb-2">Ask AI</h1>
          <Card className="rounded-lg">
            <CardContent className="flex flex-wrap items-center gap-2">
              <ConnectionScopeChips
                value={scope}
                onChange={(next) => {
                  setScope(next);
                  setSchemaScope([]);
                }}
                className="min-w-56"
              />
              {singleConnection && singleConnectionEngine === "postgres" && (
                <SchemaScopePicker
                  connectionName={singleConnection}
                  value={schemaScope}
                  onChange={setSchemaScope}
                  className="min-w-48"
                />
              )}
              <span className="flex-1" />
              <Button
                variant="secondary"
                size="sm"
                className="gap-1.5"
                onClick={() => router.push("/ai")}
                disabled={!conversationId}
              >
                <RotateCcw className="size-3.5" />
                New conversation
              </Button>
              <Button variant="secondary" size="sm" className="gap-1.5" onClick={() => setDrawerOpen(true)}>
                <HistoryIcon className="size-3.5" />
                History
              </Button>
            </CardContent>
          </Card>
        </div>

        <div className="flex-1 min-h-0 flex flex-col">{children}</div>

        {/* No boxed dock behind this cluster (Direction A doesn't have one) —
            the composer's own pill + shadow is what reads as "pinned",
            floating directly on the page background the same as the rest. */}
        <div className="shrink-0">
          <TurnLog turns={turns} activeId={activeId} onSelect={setActiveId} />
          <Composer
            disabled={scope.length === 0}
            busy={busy}
            onAsk={(q) => ask(q, askOptions)}
            onStop={stop}
            onNewConversation={startNew}
            showAutoDetectRelations={!!singleConnection}
            autoDetectRelations={autoDetectRelations}
            onAutoDetectRelationsChange={setAutoDetectRelations}
            history={questionHistory}
          />
        </div>

        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent className="flex flex-col">
            <SheetHeader>
              <SheetTitle>History</SheetTitle>
              <SheetDescription>Past conversations — picking one reopens it and re-runs its last query.</SheetDescription>
            </SheetHeader>
            <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-4 pb-4">
              <ConversationList
                conversations={conversations}
                activeId={conversationId}
                onSelect={(id) => {
                  router.push(`/ai/${id}`);
                  setDrawerOpen(false);
                }}
              />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </AiConversationContext.Provider>
  );
}
