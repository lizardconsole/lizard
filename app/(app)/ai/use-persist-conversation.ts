"use client";

// Persists the light record (turns as question+plan only, never results —
// a reload always re-runs for fresh data) whenever it or the scope it was
// asked in changes. No-ops until a conversation actually exists (idRef.current
// set, which happens the moment the first turn is asked — see ask() in
// use-ai-conversation.ts).
import { useEffect, type RefObject } from "react";
import { loadConversation, saveConversation, type ConversationTurn } from "./ai-conversations-store";
import type { Turn } from "./use-ai-conversation";

// A question long enough to need truncating for a conversation title reads
// fine cut mid-word at this length — it's a label, not prose.
const TITLE_MAX_LEN = 60;

export function usePersistConversation(
  idRef: RefObject<string | null>,
  turns: Turn[],
  scope: string[],
  schemaScope: string[],
) {
  useEffect(() => {
    const id = idRef.current;
    if (!id || turns.length === 0) return;
    const existing = loadConversation(id);
    const now = Date.now();
    // Preserves updatedAt rather than stamping it here — this fires on any
    // turns/scope change, including just opening an existing conversation,
    // and only touchConversation() (called from ask()) should move it in
    // the drawer's recency order.
    saveConversation({
      id,
      title: turns[0].question.slice(0, TITLE_MAX_LEN),
      scope,
      schemaScope,
      turns: turns.map((t): ConversationTurn => ({ id: t.id, question: t.question, plan: t.plan })),
      createdAt: existing?.createdAt ?? now,
      updatedAt: existing?.updatedAt ?? now,
    });
  }, [turns, scope, schemaScope]);
}
