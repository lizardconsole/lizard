"use client";

// Owns the live conversation: turns and the model's own context
// (conversationRef). Loading/saving to storage lives in
// use-conversation-hydration.ts and use-persist-conversation.ts — this file
// is just turn state plus the actions that mutate it (ask/rerun/startNew).
// Reopening a conversation re-runs just its last turn; older turns re-run
// on demand when their Play button is clicked (see chat-log.tsx) — there's
// no single "active" turn, every turn renders inline in the transcript.
import { useRef, useState } from "react";
import type { ModelMessage } from "ai";
import type { AiQueryEvent, AiQueryPlan, QueryResult } from "@/lib/types";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { stream } from "@/components/ai/ai-stream";
import type { AiSettingsValue } from "@/components/ai/ai-settings";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { useSignal } from "@/hooks/use-signal";
import { newConversationId, saveConversationMessages, touchConversation } from "./ai-conversations-store";
import { useConversationHydration } from "./use-conversation-hydration";
import { usePersistConversation } from "./use-persist-conversation";

export interface Turn {
  id: number;
  question: string;
  plan?: AiQueryPlan;
  result?: QueryResult;
  error?: string;
  // Broad: something is in flight for this turn (ask()'s whole lifecycle,
  // or a plain runQuery) — used to disable/spin the query dialog's Run
  // button regardless of source.
  running?: boolean;
  // Narrow: runQuery specifically is in flight, set only by runQuery below
  // (never by ask()). chat-log's own fallback loading indicator checks this
  // instead of running — ask()'s execute phase already has the composer
  // trace covering it, so this field is never true while ask() is running.
  queryRunning?: boolean;
  trace?: TraceStep[];
}

export interface AskOptions extends Partial<AiSettingsValue> {
  connections: string[];
  schemas?: string[];
}

interface UseAiConversationOptions {
  conversationId: string | null;
  scope: string[];
  schemaScope: string[];
  // Called exactly once, the first time a turn is asked on a not-yet-persisted
  // (conversationId === null) conversation — the caller (AiConversationProvider)
  // owns navigating to /ai/<id> with it; this hook only mints the id.
  onConversationId: (id: string) => void;
}

export function useAiConversation({ conversationId, scope, schemaScope, onConversationId }: UseAiConversationOptions) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const signal = useSignal();
  // Named alias: `stop` is this hook's own exported API, not a second name
  // for the controller.
  const stop = signal.abort;
  const nextId = useRef(0);
  const idRef = useRef(conversationId);
  const conversationRef = useRef<ModelMessage[] | undefined>(undefined);

  const updateTurn = (id: number, updater: (t: Turn) => Turn) =>
    setTurns((ts) => ts.map((t) => (t.id === id ? updater(t) : t)));

  const runQuery = async (id: number, plan: AiQueryPlan, sql: string) => {
    updateTurn(id, (t) => ({ ...t, running: true, queryRunning: true }));
    try {
      const result = await request.post<QueryResult>(
        "/api/query",
        { target: plan.target, connections: plan.connections, sql, dialect: plan.dialect },
        { signal: signal() },
      );
      updateTurn(id, (t) => ({
        ...t,
        running: false,
        queryRunning: false,
        plan: { ...plan, sql },
        result,
        error: undefined,
      }));
    } catch (e) {
      updateTurn(id, (t) => ({
        ...t,
        running: false,
        queryRunning: false,
        error: isAbortError(e) ? "Stopped." : String(e),
      }));
    }
  };

  const { restoredScope, markHydrated } = useConversationHydration({
    conversationId,
    idRef,
    nextIdRef: nextId,
    conversationRef,
    stop,
    setTurns,
    setBusy,
    runQuery,
  });

  usePersistConversation(idRef, turns, scope, schemaScope);

  const applyEvent = (id: number, event: AiQueryEvent) => {
    const label = traceLabelFor(event);
    if (label) {
      updateTurn(id, (t) => ({ ...t, trace: appendTraceStep(t.trace, label) }));
      return;
    }
    switch (event.type) {
      case "plan":
        updateTurn(id, (t) => ({ ...t, plan: event.plan }));
        return;
      case "result":
        updateTurn(id, (t) => ({ ...t, result: event.result, error: undefined }));
        return;
      case "error":
        updateTurn(id, (t) => ({ ...t, error: event.message }));
        return;
      case "conversation":
        conversationRef.current = event.messages;
        if (idRef.current) saveConversationMessages(idRef.current, event.messages);
        return;
      case "done":
        updateTurn(id, (t) => ({ ...t, running: false }));
        return;
    }
  };

  const ask = async (question: string, options: AskOptions) => {
    const q = question.trim();
    if (!q || busy || options.connections.length === 0) return;
    if (!idRef.current) {
      idRef.current = newConversationId();
      markHydrated(idRef.current);
      onConversationId(idRef.current);
    }
    touchConversation(idRef.current);
    const id = ++nextId.current;
    setTurns((ts) => [...ts, { id, question: q, running: true, trace: INITIAL_TRACE }]);
    setBusy(true);

    try {
      for await (const event of stream<AiQueryPlan>(
        "/api/ai/query",
        {
          question: q,
          connections: options.connections,
          autoDetectRelations: options.autoDetectRelations,
          expandScope: options.expandScope,
          maxExplorationSteps: options.maxExplorationSteps,
          temperature: options.temperature,
          schemas: options.schemas,
          conversation: conversationRef.current,
        },
        signal(),
      )) {
        applyEvent(id, event);
      }
    } catch (e) {
      applyEvent(id, { type: "error", message: isAbortError(e) ? "Stopped." : String(e) });
    } finally {
      applyEvent(id, { type: "done" });
      setBusy(false);
    }
  };

  const rerun = async (id: number, sql: string) => {
    const turn = turns.find((t) => t.id === id);
    if (!turn?.plan) return;
    await runQuery(id, turn.plan, sql);
  };

  // Local-only reset, no navigation — startNew+ask() (Ctrl+Enter) lands
  // directly on the new conversation's URL without detouring through /ai.
  const startNew = () => {
    stop();
    idRef.current = null;
    markHydrated(null);
    nextId.current = 0;
    setTurns([]);
    conversationRef.current = undefined;
  };

  return { turns, busy, ask, rerun, startNew, stop, restoredScope };
}
