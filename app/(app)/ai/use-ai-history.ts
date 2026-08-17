"use client";

// The Ask AI page's persisted "History" drawer — separate from live
// conversation memory (use-ai-conversation.ts's in-memory-only
// conversationRef): this is a plain localStorage log of settled plans a user
// can jump back to and re-run directly, same convention as Explore's own
// history (app/(app)/explore/explore-context.tsx's HISTORY_KEY) but scoped to
// this page since /ai sits outside ExploreProvider.
import { useEffect, useState } from "react";
import type { AiQueryPlan } from "@/lib/types";

export interface AiHistoryEntry {
  question: string;
  plan: AiQueryPlan;
  ranAt: number;
}

const HISTORY_KEY = "lizard.ai.history";
const HISTORY_LIMIT = 100;

function loadHistory(): AiHistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function saveHistory(entries: AiHistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
  } catch {
    /* ignore (private browsing, quota, etc.) */
  }
}

export function useAiHistory() {
  const [entries, setEntries] = useState<AiHistoryEntry[]>([]);
  useEffect(() => setEntries(loadHistory()), []);

  // The persist happens beside setState, not inside an updater — see
  // explore-context.tsx's recordHistory for why (a state updater must stay
  // pure; a localStorage write in one fires at arbitrary/duplicate times).
  const record = (question: string, plan: AiQueryPlan) => {
    const next = [
      { question, plan, ranAt: Date.now() },
      ...entries.filter((e) => e.question !== question),
    ].slice(0, HISTORY_LIMIT);
    setEntries(next);
    saveHistory(next);
  };

  return { entries, record };
}
