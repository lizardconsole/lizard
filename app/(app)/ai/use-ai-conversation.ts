"use client";

// Owns the live conversation: the growing list of turns shown in the compact
// log, which one is active (shown in the preview pane + pinned SQL strip),
// and the model's own conversation memory (conversationRef) that makes a
// follow-up question actually build on the last one.
//
// conversationRef is intentionally in-memory only, not localStorage — real
// model context only needs to survive the current session (see
// app/api/ai/query/route.ts's `conversation` request field / `conversation`
// SSE event), not across reloads. use-ai-history.ts is the separate,
// persisted "run this again" log.
import { useRef, useState } from "react";
import type { ModelMessage } from "ai";
import type { AiQueryEvent, AiQueryPlan, QueryResult } from "@/lib/types";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { streamAiEvents, isAbortError } from "@/components/ai/ai-stream";
import { useSignal } from "@/hooks/use-signal";
import type { AiHistoryEntry } from "@/app/(app)/ai/use-ai-history";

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
  // Called once a question resolves in a runnable plan, so the caller can
  // record it in the persisted history drawer — not called for rerun()/
  // loadFromHistory(), which don't represent a new question being asked.
  onSettled?: (question: string, plan: AiQueryPlan) => void;
}

export function useAiConversation(opts: UseAiConversationOptions = {}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [signal, stop] = useSignal();
  const nextId = useRef(0);
  const conversationRef = useRef<ModelMessage[] | undefined>(undefined);

  const activeTurn = turns.find((t) => t.id === activeId) ?? turns[turns.length - 1];

  const updateTurn = (id: number, updater: (t: Turn) => Turn) =>
    setTurns((ts) => ts.map((t) => (t.id === id ? updater(t) : t)));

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
        return;
      case "done":
        updateTurn(id, (t) => ({ ...t, running: false }));
        return;
    }
  };

  const ask = async (question: string, options: AskOptions) => {
    const q = question.trim();
    if (!q || busy || options.connections.length === 0) return;
    const id = ++nextId.current;
    setTurns((ts) => [...ts, { id, question: q, running: true, trace: INITIAL_TRACE }]);
    setActiveId(id);
    setBusy(true);

    let planForThisTurn: AiQueryPlan | undefined;
    let succeeded = false;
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
        if (event.type === "plan") planForThisTurn = event.plan;
        if (event.type === "result") succeeded = true;
        applyEvent(id, event);
      }
    } catch (e) {
      applyEvent(id, { type: "error", message: isAbortError(e) ? "Stopped." : String(e) });
    } finally {
      applyEvent(id, { type: "done" });
      setBusy(false);
    }
    if (succeeded && planForThisTurn) opts.onSettled?.(q, planForThisTurn);
  };

  const rerun = async (id: number, sql: string) => {
    const turn = turns.find((t) => t.id === id);
    if (!turn?.plan) return;
    const plan = turn.plan;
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

  // Replays a persisted history entry directly against /api/query — no model
  // call, so it doesn't touch conversationRef. Added as a new turn in the
  // current session's log rather than replacing it.
  const loadFromHistory = async (entry: AiHistoryEntry) => {
    const id = ++nextId.current;
    const plan = entry.plan;
    setTurns((ts) => [...ts, { id, question: entry.question, plan, running: true }]);
    setActiveId(id);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: plan.target, connections: plan.connections, sql: plan.sql, dialect: plan.dialect }),
        signal: signal(),
      });
      const body = await res.json();
      updateTurn(id, (t) => ({ ...t, running: false, result: res.ok ? body : undefined, error: res.ok ? undefined : body.error }));
    } catch (e) {
      updateTurn(id, (t) => ({ ...t, running: false, error: isAbortError(e) ? "Stopped." : String(e) }));
    }
  };

  const startNew = () => {
    stop();
    setTurns([]);
    setActiveId(null);
    conversationRef.current = undefined;
  };

  return { turns, activeId, setActiveId, activeTurn, busy, ask, rerun, loadFromHistory, startNew, stop };
}
