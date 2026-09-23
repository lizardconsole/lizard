"use client";

import type { ModelMessage } from "ai";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import type { TraceStep } from "@/components/ai/agent-trace";
import { randomId } from "@/lib/id";
import { capped } from "@/lib/utils";

export interface ConversationTurn {
  id: number;
  question: string;
  plan?: AiQueryPlan | undefined;
  trace?: TraceStep[] | undefined;
  dbml?: string | undefined;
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
const MESSAGES_PER_CONVERSATION_LIMIT = 50;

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
  } catch {}
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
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

export function saveConversation(record: ConversationRecord): void {
  writeJson(recordKey(record.id), record);

  const index = listConversations().filter((c) => c.id !== record.id);
  const summary: ConversationSummary = {
    id: record.id,
    title: record.title,
    scope: record.scope,
    updatedAt: record.updatedAt,
  };
  writeJson(INDEX_KEY, [summary, ...index].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, INDEX_LIMIT));
}

export function touchConversation(id: string): void {
  const record = loadConversation(id);
  if (!record) return;
  saveConversation({ ...record, updatedAt: Date.now() });
}

export function saveConversationMessages(id: string, messages: ModelMessage[]): void {
  writeJson(messagesKey(id), capped(messages, MESSAGES_PER_CONVERSATION_LIMIT, { fromEnd: true }));

  const withMessages = listConversations()
    .filter((c) => c.id !== id && localStorage.getItem(messagesKey(c.id)) !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  for (const c of withMessages.slice(MESSAGES_LIMIT - 1)) {
    try {
      localStorage.removeItem(messagesKey(c.id));
    } catch {}
  }
}

export function deleteConversation(id: string): void {
  removeKey(recordKey(id));
  removeKey(messagesKey(id));
  writeJson(
    INDEX_KEY,
    listConversations().filter((c) => c.id !== id),
  );
}
