"use client";

import { useEffect, type RefObject } from "react";
import { saveConversation, type ConversationTurn } from "./ai-conversations-store";
import type { Turn } from "./use-ai-conversation";

const TITLE_MAX_LEN = 60;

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
