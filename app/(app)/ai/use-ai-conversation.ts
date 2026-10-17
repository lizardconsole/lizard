"use client";

import { useRef, useState } from "react";
import type { ModelMessage } from "ai";
import type { AiQueryEvent, QueryResult } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import type { AiSettingsValue } from "@/components/ai/ai-settings";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { useSignal } from "@/hooks/signal";
import { newConversationId, saveConversationMessages, touchConversation } from "./ai-conversations-store";
import { useConversationHydration } from "./use-conversation-hydration";
import { usePersistConversation } from "./use-persist-conversation";

export interface Turn {
  id: number;
  question: string;
  plan: AiQueryPlan | undefined;
  result: QueryResult | undefined;
  error: string | undefined;
  running: boolean;
  queryRunning: boolean;
  trace: TraceStep[];
  dbml?: string | undefined;
}

export interface AskOptions extends Partial<AiSettingsValue> {
  connections: string[];
  schemas: string[] | undefined;
}

interface UseAiConversationOptions {
  conversationId: string | null;
  scope: string[];
  schemaScope: string[];
  onConversationId(id: string): void;
}

export function useAiConversation({ conversationId, scope, schemaScope, onConversationId }: UseAiConversationOptions) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const signal = useSignal();
  const stop = signal.abort;
  const nextId = useRef(0);
  const idRef = useRef(conversationId);
  const conversationRef = useRef<ModelMessage[] | undefined>(undefined);

  const updateTurn = (id: number, updater: (t: Turn) => Turn) => setTurns((ts) => ts.map((t) => (t.id === id ? updater(t) : t)));

  const runQuery = async (id: number, plan: AiQueryPlan, sql: string) => {
    const updatedPlan: AiQueryPlan = { ...plan, sql };
    updateTurn(id, (t) => ({ ...t, running: true, queryRunning: true, plan: updatedPlan }));
    try {
      const result = await request.post<QueryResult>(
        "/api/query",
        { target: updatedPlan.target, connections: updatedPlan.connections, sql, dialect: updatedPlan.dialect },
        { signal: signal() },
      );
      updateTurn(id, (t) => ({
        ...t,
        running: false,
        queryRunning: false,
        plan: updatedPlan,
        result,
        error: undefined,
      }));
    } catch (e) {
      updateTurn(id, (t) => ({
        ...t,
        running: false,
        queryRunning: false,
        plan: updatedPlan,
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
    if (event.type === "dbml") {
      updateTurn(id, (t) => ({
        ...t,
        dbml: t.dbml ? `${t.dbml}\n\n${event.dbml}` : event.dbml,
      }));
      return;
    }

    const label = traceLabelFor(event);
    if (label) {
      const dbml = "dbml" in event && typeof event.dbml === "string" ? event.dbml : undefined;
      const input = "input" in event ? event.input : undefined;
      const output = "output" in event ? event.output : undefined;
      const name = "name" in event ? event.name : undefined;
      const type = event.type;

      updateTurn(id, (t) => ({
        ...t,
        dbml: dbml ? (t.dbml ? `${t.dbml}\n\n${dbml}` : dbml) : t.dbml,
        trace: appendTraceStep(t.trace, {
          label,
          type,
          name,
          input,
          output,
          dbml,
        }),
      }));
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
    void touchConversation(idRef.current).catch(() => {});
    const id = ++nextId.current;
    setTurns((ts) => [
      ...ts,
      {
        id,
        question: q,
        running: true,
        queryRunning: false,
        plan: undefined,
        result: undefined,
        error: undefined,
        trace: INITIAL_TRACE,
      },
    ]);
    setBusy(true);

    try {
      for await (const event of request.sse.post<AiQueryEvent>(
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
        { signal: signal() },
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

  const updateTurnPlan = (id: number, plan: AiQueryPlan) => {
    updateTurn(id, (t) => ({ ...t, plan }));
  };

  const rerun = async (id: number, sql: string, planOverrides?: Partial<AiQueryPlan>) => {
    const turn = turns.find((t) => t.id === id);
    if (!turn?.plan) return;
    const plan: AiQueryPlan = planOverrides ? { ...turn.plan, ...planOverrides, sql } : { ...turn.plan, sql };
    await runQuery(id, plan, sql);
  };

  const startNew = () => {
    stop();
    idRef.current = null;
    markHydrated(null);
    nextId.current = 0;
    setTurns([]);
    conversationRef.current = undefined;
  };

  return { turns, busy, ask, rerun, updateTurnPlan, startNew, stop, restoredScope };
}
