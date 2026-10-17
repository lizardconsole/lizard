"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { ModelMessage } from "ai";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { loadConversation, loadConversationMessages } from "./ai-conversations-store";
import type { Turn } from "./use-ai-conversation";

const NOT_HYDRATED = Symbol("not-hydrated");

export interface UseConversationHydrationOptions {
  conversationId: string | null;
  idRef: RefObject<string | null>;
  nextIdRef: RefObject<number>;
  conversationRef: RefObject<ModelMessage[] | undefined>;
  stop(): void;
  setTurns(turns: Turn[]): void;
  setBusy(busy: boolean): void;
  runQuery(id: number, plan: AiQueryPlan, sql: string): Promise<void>;
}

interface RestoredScope {
  scope: string[];
  schemaScope: string[];
}

export function useConversationHydration({
  conversationId,
  idRef,
  nextIdRef,
  conversationRef,
  stop,
  setTurns,
  setBusy,
  runQuery,
}: UseConversationHydrationOptions) {
  const hydratedForRef = useRef<string | null | typeof NOT_HYDRATED>(NOT_HYDRATED);
  const [restoredScope, setRestoredScope] = useState<RestoredScope | null>(null);

  useEffect(() => {
    if (conversationId === hydratedForRef.current) return;
    hydratedForRef.current = conversationId;

    idRef.current = conversationId;
    nextIdRef.current = 0;
    stop();
    setBusy(false);

    if (!conversationId) {
      setTurns([]);
      conversationRef.current = undefined;
      setRestoredScope(null);
      return;
    }

    let cancelled = false;
    void Promise.all([loadConversation(conversationId), loadConversationMessages(conversationId)])
      .catch(() => [null, undefined] as const)
      .then(([record, history]) => {
        if (cancelled) return;
        conversationRef.current = history;
        if (!record || record.turns.length === 0) {
          setTurns([]);
          setRestoredScope(null);
          return;
        }

        setRestoredScope({ scope: record.scope, schemaScope: record.schemaScope });
        nextIdRef.current = Math.max(...record.turns.map((t) => t.id));
        const hydrated: Turn[] = record.turns.map((t) => ({
          id: t.id,
          question: t.question,
          plan: t.plan,
          result: undefined,
          error: undefined,
          running: false,
          queryRunning: false,
          trace: [],
          dbml: undefined,
        }));
        setTurns(hydrated);
        const last = hydrated.at(-1);
        if (last?.plan) runQuery(last.id, last.plan, last.plan.sql);
      });

    return () => {
      cancelled = true;
      hydratedForRef.current = NOT_HYDRATED;
    };
  }, [conversationId]);

  const markHydrated = (id: string | null) => {
    hydratedForRef.current = id;
  };

  return { restoredScope, markHydrated };
}
