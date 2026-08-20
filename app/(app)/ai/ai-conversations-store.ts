"use client";

// Client-only conversation persistence — localStorage, no server component.
// Three tiers, deliberately separate keys (not one big blob) so listing
// conversations in the History drawer never has to parse every
// conversation's turns, and replaying a conversation's past turns never has
// to parse its (much heavier) model-context blob:
//
//   ai.conversations               index: ConversationSummary[] — drawer list
//   ai.conversations.<id>          light record: turns (question + plan, NO
//                                   results — those are re-run on demand,
//                                   never cached) + the scope it was asked in
//   ai.conversations.<id>.messages heavy record: the model's own ModelMessage[]
//                                   context — only read when actually asking
//                                   a follow-up, not for viewing/replaying
//
// The index and light records are capped generously (INDEX_LIMIT) since
// they're small. The heavy .messages blob is what can actually approach
// localStorage's quota, so it's evicted independently and much tighter
// (MESSAGES_LIMIT, LRU by updatedAt) — an evicted conversation keeps its
// full turn history and stays replayable, it just starts fresh model
// context if you ask a follow-up in it.
import type { ModelMessage } from "ai";
import type { AiQueryPlan } from "@/lib/types";
import { randomId } from "@/lib/id";

export interface ConversationTurn {
  id: number;
  question: string;
  plan?: AiQueryPlan;
}

export interface ConversationSummary {
  id: string;
  title: string;
  scope: string[];
  updatedAt: number;
}

export interface ConversationRecord extends ConversationSummary {
  schemaScope: string[];
  turns: ConversationTurn[];
  createdAt: number;
}

const INDEX_KEY = "ai.conversations";
const INDEX_LIMIT = 200;
const MESSAGES_LIMIT = 30;

function recordKey(id: string): string {
  return `ai.conversations.${id}`;
}
function messagesKey(id: string): string {
  return `ai.conversations.${id}.messages`;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore (private browsing, quota, etc.) — a failed save just means
       this write is lost, same as any other client-side preference. */
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore, same as writeJson above */
  }
}

export function newConversationId(): string {
  return randomId();
}

export function listConversations(): ConversationSummary[] {
  return readJson<ConversationSummary[]>(INDEX_KEY) ?? [];
}

export function loadConversation(id: string): ConversationRecord | null {
  return readJson<ConversationRecord>(recordKey(id));
}

export function loadConversationMessages(id: string): ModelMessage[] | undefined {
  return readJson<ModelMessage[]>(messagesKey(id)) ?? undefined;
}

// Upserts the light record + its index entry, sorted by updatedAt — not
// prepended by call order, so a reactive save that doesn't bump updatedAt
// can't reorder the drawer's list.
export function saveConversation(record: ConversationRecord): void {
  writeJson(recordKey(record.id), record);

  const index = listConversations().filter((c) => c.id !== record.id);
  const summary: ConversationSummary = {
    id: record.id,
    title: record.title,
    scope: record.scope,
    updatedAt: record.updatedAt,
  };
  writeJson(
    INDEX_KEY,
    [summary, ...index].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, INDEX_LIMIT),
  );
}

// The only place updatedAt should advance — call when a question is
// actually asked, not from reactive persistence.
export function touchConversation(id: string): void {
  const record = loadConversation(id);
  if (!record) return;
  saveConversation({ ...record, updatedAt: Date.now() });
}

// Separate from saveConversation: asking a follow-up updates the messages
// blob far more often than the rest of the record changes shape, and this
// is the one write worth evicting LRU-style to bound total storage. The
// index's own updatedAt (kept in sync by saveConversation) is close enough
// for an LRU heuristic — no need to re-read every conversation's full
// record just to sort by recency.
export function saveConversationMessages(id: string, messages: ModelMessage[]): void {
  writeJson(messagesKey(id), messages);

  const withMessages = listConversations()
    .filter((c) => c.id !== id && localStorage.getItem(messagesKey(c.id)) !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  for (const c of withMessages.slice(MESSAGES_LIMIT - 1)) {
    try {
      localStorage.removeItem(messagesKey(c.id));
    } catch {
      /* ignore */
    }
  }
}

// Removes all three tiers for one conversation and its index entry.
export function deleteConversation(id: string): void {
  removeKey(recordKey(id));
  removeKey(messagesKey(id));
  writeJson(
    INDEX_KEY,
    listConversations().filter((c) => c.id !== id),
  );
}
