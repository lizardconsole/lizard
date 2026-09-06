"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { History as HistoryIcon, RotateCcw } from "lucide-react";
import { usePref } from "@/hooks/use-pref";
import { useConnections } from "@/components/connections/use-connections";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { AiSettingsPopover, type AiSettingsValue } from "@/components/ai/ai-settings-popover";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SCOPE_PREF_KEY, aiScopedPrefKey } from "@/lib/ai-pref-keys";
import { config } from "@/config/client";
import { Composer } from "./composer";
import { HistoryDrawer } from "./history/history-drawer";
import { useAiConversation, type Turn } from "./use-ai-conversation";
import { useRestoreScope } from "./use-restore-scope";

interface AiConversationContextValue {
  turns: Turn[];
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
  const [drawerOpen, setDrawerOpen] = useState(false);

  const { singleConnection, singleConnectionInfo, scopeIds, schemaScope, setSchemaScope } = useAiScopePrefs(scope);
  const singleConnectionEngine = singleConnectionInfo?.engine;

  const settingKey = (name: string) => aiScopedPrefKey(name, scopeIds, schemaScope);
  const [rawSettings, setRawSettings] = usePref<Omit<AiSettingsValue, "temperature"> & { temperature?: number }>(
    settingKey("settings"),
    { autoDetectRelations: false, maxExplorationSteps: config.AI_MAX_EXPLORATION_STEPS },
  );
  const effectiveTemperature =
    rawSettings.temperature ?? (rawSettings.autoDetectRelations ? 0 : config.AI_TEMPERATURE_DEFAULT);
  const settings: AiSettingsValue = { ...rawSettings, temperature: effectiveTemperature };
  const setSettings = (next: AiSettingsValue) =>
    setRawSettings({
      ...next,
      temperature: next.temperature === effectiveTemperature ? rawSettings.temperature : next.temperature,
    });

  const { turns, busy, ask, rerun, startNew, stop, restoredScope } = useAiConversation({
    conversationId,
    scope,
    schemaScope,
    onConversationId: (id) => router.replace(`/ai/${id}`),
  });

  useRestoreScope(restoredScope, setScope);

  const { data: firstConnection } = useConnections();
  const didDefaultScope = useRef(scope.length > 0);
  useEffect(() => {
    const first = firstConnection?.[0]?.name;
    if (!didDefaultScope.current && first) {
      didDefaultScope.current = true;
      setScope([first]);
    }
  }, [firstConnection]);

  const askOptions = {
    connections: scope,
    autoDetectRelations: settings.autoDetectRelations,
    maxExplorationSteps: settings.maxExplorationSteps,
    temperature: settings.temperature,
    schemas: schemaScope.length ? schemaScope : undefined,
  };

  const questionHistory = [...turns].reverse().map((t) => t.question);

  return (
    <AiConversationContext.Provider
      value={{
        turns,
        ask: (question) => ask(question, askOptions),
        rerun,
        stop,
      }}
    >
      <div className="h-full flex flex-col">
        <div className="shrink-0 border-b px-4 pt-4 pb-3" style={{ borderColor: "var(--border)" }}>
          <Breadcrumbs className="mb-3" items={[{ label: "Home", link: "/" }, { label: "Ask AI" }]} />
          <Card>
            <CardContent className="flex flex-wrap items-center gap-2">
              <ConnectionScopePicker value={scope} onChange={setScope} className="min-w-56" />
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
        <div className="shrink-0">
          <Composer
            disabled={scope.length === 0}
            busy={busy}
            onAsk={(q) => ask(q, askOptions)}
            onStop={stop}
            onNewConversation={startNew}
            history={questionHistory}
            trace={turns.at(-1)?.trace}
            settingsSlot={<AiSettingsPopover value={settings} onChange={setSettings} />}
          />
        </div>

        <HistoryDrawer open={drawerOpen} onOpenChange={setDrawerOpen} activeId={conversationId} />
      </div>
    </AiConversationContext.Provider>
  );
}
