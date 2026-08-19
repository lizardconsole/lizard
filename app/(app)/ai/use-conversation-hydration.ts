"use client";

// Loads a conversation from storage whenever the route's conversationId
// changes, and eagerly re-runs just its last turn so the preview pane isn't
// blank on open. Split out from use-ai-conversation.ts because this one
// effect carries real edge-case weight of its own: it has to tell "the URL
// changed because someone opened a different conversation" apart from "the
// URL changed because ask() just minted this conversation's own id" (the
// latter must not re-hydrate over the turn ask() just optimistically added
// — see markHydrated below), and it has to survive React StrictMode's
// dev-only mount→cleanup→remount cycle without getting stuck.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { ModelMessage } from "ai";
import type { AiQueryPlan } from "@/lib/types";
import { loadConversation, loadConversationMessages } from "./ai-conversations-store";
import type { Turn } from "./use-ai-conversation";

// Distinct from every real conversationId (string | null) so the guard
// below can't mistake "never hydrated yet" for "already hydrated for this
// id" on the very first render.
const NOT_HYDRATED = Symbol("not-hydrated");

export interface UseConversationHydrationOptions {
  conversationId: string | null;
  idRef: RefObject<string | null>;
  nextIdRef: RefObject<number>;
  conversationRef: RefObject<ModelMessage[] | undefined>;
  stop: () => void;
  setTurns: (turns: Turn[]) => void;
  setActiveId: (id: number | null) => void;
  setBusy: (busy: boolean) => void;
  runQuery: (id: number, plan: AiQueryPlan, sql: string) => Promise<void>;
}

export function useConversationHydration({
  conversationId,
  idRef,
  nextIdRef,
  conversationRef,
  stop,
  setTurns,
  setActiveId,
  setBusy,
  runQuery,
}: UseConversationHydrationOptions) {
  const hydratedForRef = useRef<string | null | typeof NOT_HYDRATED>(NOT_HYDRATED);
  // What this conversation was actually asked with, restored from storage —
  // the caller applies this to its scope picker on load so reopening an old
  // conversation shows what it was really about, not just whatever the
  // global "last used" pref currently has.
  const [restoredScope, setRestoredScope] = useState<{ scope: string[]; schemaScope: string[] } | null>(null);

  useEffect(() => {
    if (conversationId === hydratedForRef.current) return;
    hydratedForRef.current = conversationId;

    idRef.current = conversationId;
    nextIdRef.current = 0;
    stop();
    setBusy(false);

    if (!conversationId) {
      setTurns([]);
      setActiveId(null);
      conversationRef.current = undefined;
      setRestoredScope(null);
      return;
    }

    const record = loadConversation(conversationId);
    conversationRef.current = loadConversationMessages(conversationId);
    if (!record || record.turns.length === 0) {
      setTurns([]);
      setActiveId(null);
      setRestoredScope(null);
      return;
    }

    setRestoredScope({ scope: record.scope, schemaScope: record.schemaScope });
    nextIdRef.current = Math.max(...record.turns.map((t) => t.id));
    const hydrated: Turn[] = record.turns.map((t) => ({ id: t.id, question: t.question, plan: t.plan }));
    setTurns(hydrated);
    const last = hydrated[hydrated.length - 1];
    setActiveId(last.id);
    if (last.plan) runQuery(last.id, last.plan, last.plan.sql);

    // Reset the guard on cleanup, not just set it on entry: StrictMode
    // double-invokes this effect in dev, and its cleanup aborts the eager
    // runQuery fetch above (via the shared signal in useSignal). Without
    // resetting here, the remount's guard would see conversationId already
    // marked hydrated and skip retrying it, permanently stranding the turn
    // on the aborted request's "Stopped." error. Production never
    // double-invokes effects, so this is a no-op there.
    return () => {
      hydratedForRef.current = NOT_HYDRATED;
    };
    // stop/runQuery are stable enough in practice for this mount-keyed
    // effect (defined fresh each render, but this only needs to run once
    // per conversationId change) — re-listing them would refire on every
    // render, exactly what this effect must not do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Lets ask()/startNew() preempt the guard when THEY change idRef — that
  // transition is this component's own navigation echo, not "open a
  // different conversation," and must not re-hydrate over (or reset) the
  // turn that was just optimistically added.
  const markHydrated = (id: string | null) => {
    hydratedForRef.current = id;
  };

  return { restoredScope, markHydrated };
}
