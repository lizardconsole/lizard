"use client";

// Owns the live conversation: turns, which one is active, and the model's
// own context (conversationRef). Loading/saving to storage lives in
// use-conversation-hydration.ts and use-persist-conversation.ts — this file
// is just turn state plus the actions that mutate it (ask/rerun/selectTurn/
// startNew). Reopening a conversation re-runs just its last turn; older
// turns re-run lazily on click.
import { useRef, useState } from "react";
import type { ModelMessage } from "ai";
import type { AiQueryEvent, AiQueryPlan, QueryResult } from "@/lib/types";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { streamAiEvents, isAbortError } from "@/components/ai/ai-stream";
import { useSignal } from "@/hooks/use-signal";
import { newConversationId, saveConversationMessages } from "./ai-conversations-store";
import { useConversationHydration } from "./use-conversation-hydration";
import { usePersistConversation } from "./use-persist-conversation";

export interface Turn {
  id: number;
  question: string;
  plan?: AiQueryPlan;
  result?: QueryResult;
  error?: string;
  running?: boolean;
  trace?: TraceStep[];
}

export interface AskOptions {
  connections: string[];
  autoDetectRelations: boolean;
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
  const [activeId, setActiveId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [signal, stop] = useSignal();
  const nextId = useRef(0);
  const idRef = useRef(conversationId);
  const conversationRef = useRef<ModelMessage[] | undefined>(undefined);

  const activeTurn = turns.find((t) => t.id === activeId) ?? turns[turns.length - 1];

  const updateTurn = (id: number, updater: (t: Turn) => Turn) =>
    setTurns((ts) => ts.map((t) => (t.id === id ? updater(t) : t)));

  const runQuery = async (id: number, plan: AiQueryPlan, sql: string) => {
    updateTurn(id, (t) => ({ ...t, running: true }));
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: plan.target, connections: plan.connections, sql, dialect: plan.dialect }),
        signal: signal(),
      });
      const body = await res.json();
      updateTurn(id, (t) => ({
        ...t,
        running: false,
        plan: { ...plan, sql },
        result: res.ok ? body : undefined,
        error: res.ok ? undefined : body.error,
      }));
    } catch (e) {
      updateTurn(id, (t) => ({ ...t, running: false, error: isAbortError(e) ? "Stopped." : String(e) }));
    }
  };

  const { restoredScope, markHydrated } = useConversationHydration({
    conversationId,
    idRef,
    nextIdRef: nextId,
    conversationRef,
    stop,
    setTurns,
    setActiveId,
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
    const id = ++nextId.current;
    setTurns((ts) => [...ts, { id, question: q, running: true, trace: INITIAL_TRACE }]);
    setActiveId(id);
    setBusy(true);

    try {
      for await (const event of streamAiEvents<AiQueryPlan>(
        "/api/ai/query",
        {
          question: q,
          connections: options.connections,
          autoDetectRelations: options.autoDetectRelations,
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

  // Selecting an older turn in the log that hasn't been run yet this
  // session (hydrated from storage, no result) — lazy re-run on demand
  // rather than eagerly running every turn on load.
  const selectTurn = (id: number) => {
    setActiveId(id);
    const turn = turns.find((t) => t.id === id);
    if (turn && turn.plan && !turn.result && !turn.running) runQuery(id, turn.plan, turn.plan.sql);
  };

  // Local-only reset, no navigation — startNew+ask() (Ctrl+Enter) lands
  // directly on the new conversation's URL without detouring through /ai.
  const startNew = () => {
    stop();
    idRef.current = null;
    markHydrated(null);
    nextId.current = 0;
    setTurns([]);
    setActiveId(null);
    conversationRef.current = undefined;
  };

  return { turns, activeId, setActiveId: selectTurn, activeTurn, busy, ask, rerun, startNew, stop, restoredScope };
}
