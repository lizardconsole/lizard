"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ModelMessage } from "ai";
import type { AiQueryEvent, QueryResult } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import type { AiSettingsValue } from "@/components/ai/ai-settings";
import { useConnection } from "@/components/connections/hooks";
import { SCHEMA_SCOPE_PREF_KEY } from "@/components/ai/hooks";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { userConnPrefKey } from "@/lib/query-keys";
import { useSignal } from "@/hooks/signal";
import {
  loadConversation,
  loadConversationMessages,
  newConversationId,
  saveConversation,
  saveConversationMessages,
  touchConversation,
  type ConversationTurn,
} from "./ai-conversations-store";

const NOT_HYDRATED = Symbol("not-hydrated");
const TITLE_MAX_LEN = 60;
const BOTTOM_THRESHOLD_PX = 80;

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

export function usePersistConversation(idRef: RefObject<string | null>, turns: Turn[], scope: string[], schemaScope: string[]) {
  useEffect(() => {
    const id = idRef.current;
    const first = turns[0];
    if (!id || !first) return;
    void saveConversation({
      id,
      title: first.question.slice(0, TITLE_MAX_LEN),
      scope,
      schemaScope,
      turns: turns.map((t): ConversationTurn => {
        const turn: ConversationTurn = { id: t.id, question: t.question };
        if (t.plan) turn.plan = t.plan;
        return turn;
      }),
    }).catch(() => {});
  }, [turns, scope, schemaScope]);
}

export function useRestoreScope(restoredScope: RestoredScope | null, setScope: (next: string[]) => void): void {
  const connectionName = restoredScope?.scope.length === 1 ? restoredScope.scope[0] : null;
  const { connection } = useConnection(connectionName ?? undefined);
  const connectionId = connection?.id ?? null;
  const qc = useQueryClient();

  useEffect(() => {
    if (!restoredScope) return;
    if (connectionName && !connectionId) return;
    setScope(restoredScope.scope);
    if (connectionId) {
      qc.setQueryData(userConnPrefKey(connectionId, SCHEMA_SCOPE_PREF_KEY), restoredScope.schemaScope);
      request.post("/api/conn-prefs", { connectionId, key: SCHEMA_SCOPE_PREF_KEY, value: restoredScope.schemaScope }).catch(() => {});
    }
  }, [restoredScope, connectionId, connectionName]);
}

function scrollToBottom(el: HTMLElement): void {
  el.scrollTop = el.scrollHeight;
}

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD_PX;
}

export function useScrollToLatest<T extends HTMLElement>(key: unknown) {
  const [el, setEl] = useState<T | null>(null);
  const stuckToBottom = useRef(true);

  useEffect(() => {
    if (!el) return;
    const onScroll = () => {
      stuckToBottom.current = isNearBottom(el);
    };
    const content = el.firstElementChild;
    const observer = new ResizeObserver(() => {
      if (stuckToBottom.current) scrollToBottom(el);
    });
    el.addEventListener("scroll", onScroll, { passive: true });
    if (content) observer.observe(content);
    return () => {
      el.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [el]);

  useEffect(() => {
    if (!el) return;
    stuckToBottom.current = true;
    scrollToBottom(el);
  }, [el, key]);

  return setEl;
}
