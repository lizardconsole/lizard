"use client";

import type { ModelMessage } from "ai";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import type { TraceStep } from "@/components/ai/agent-trace";
import { request } from "@/lib/request";
import { v7 } from "@/lib/uuid";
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

export interface ConversationFields {
  id: string;
  title: string;
  scope: string[];
  schemaScope: string[];
  turns: ConversationTurn[];
}

const INDEX_KEY = "ai.conversations";
const INDEX_LIMIT = 200;
const MESSAGES_PER_CONVERSATION_LIMIT = 50;
const WRITE_DEBOUNCE_MS = 400;

function recordKey(id: string): string {
  return `ai.conversations.${id}`;
}

function messagesKey(id: string): string {
  return `ai.conversations.${id}.messages`;
}

const records = new Map<string, ConversationRecord | null>();
const messages = new Map<string, ModelMessage[] | null>();
const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();
let index: Promise<ConversationSummary[]> | null = null;

function scheduleWrite(key: string, read: () => unknown): void {
  clearTimeout(pendingWrites.get(key));
  pendingWrites.set(
    key,
    setTimeout(() => {
      pendingWrites.delete(key);
      void request.cache.put(key, read()).catch(() => {});
    }, WRITE_DEBOUNCE_MS),
  );
}

function removeEntry(key: string): void {
  clearTimeout(pendingWrites.get(key));
  pendingWrites.delete(key);
  void request.cache.remove(key).catch(() => {});
}

function readLegacy<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function migrateLegacy(): Promise<ConversationSummary[]> {
  const legacy = readLegacy<ConversationSummary[]>(INDEX_KEY);
  if (!legacy?.length) return [];
  for (const summary of legacy) {
    const record = readLegacy<ConversationRecord>(recordKey(summary.id));
    const history = readLegacy<ModelMessage[]>(messagesKey(summary.id));
    if (record) await request.cache.put(recordKey(summary.id), record);
    if (history) await request.cache.put(messagesKey(summary.id), history);
  }
  await request.cache.put(INDEX_KEY, legacy);
  for (const summary of legacy) {
    localStorage.removeItem(recordKey(summary.id));
    localStorage.removeItem(messagesKey(summary.id));
  }
  localStorage.removeItem(INDEX_KEY);
  return legacy;
}

async function loadIndex(): Promise<ConversationSummary[]> {
  const stored = await request.cache.get<ConversationSummary[]>(INDEX_KEY);
  if (stored) return stored;
  return migrateLegacy().catch(() => []);
}

function currentIndex(): Promise<ConversationSummary[]> {
  index ??= loadIndex().catch((e) => {
    index = null;
    throw e;
  });
  return index;
}

async function writeIndex(update: (current: ConversationSummary[]) => ConversationSummary[]): Promise<void> {
  const current = await currentIndex();
  const next = update(current).sort((a, b) => b.updatedAt - a.updatedAt);
  const kept = next.slice(0, INDEX_LIMIT);
  for (const dropped of next.slice(INDEX_LIMIT)) {
    records.delete(dropped.id);
    messages.delete(dropped.id);
    removeEntry(recordKey(dropped.id));
    removeEntry(messagesKey(dropped.id));
  }
  index = Promise.resolve(kept);
  scheduleWrite(INDEX_KEY, () => kept);
}

export function newConversationId(): string {
  return v7();
}

export function listConversations(): Promise<ConversationSummary[]> {
  return currentIndex();
}

export async function loadConversation(id: string): Promise<ConversationRecord | null> {
  if (!records.has(id)) records.set(id, await request.cache.get<ConversationRecord>(recordKey(id)));
  return records.get(id) ?? null;
}

export async function loadConversationMessages(id: string): Promise<ModelMessage[] | undefined> {
  if (!messages.has(id)) messages.set(id, await request.cache.get<ModelMessage[]>(messagesKey(id)));
  return messages.get(id) ?? undefined;
}

function saveRecord(record: ConversationRecord): Promise<void> {
  records.set(record.id, record);
  scheduleWrite(recordKey(record.id), () => records.get(record.id));
  const summary: ConversationSummary = { id: record.id, title: record.title, scope: record.scope, updatedAt: record.updatedAt };
  return writeIndex((current) => [summary, ...current.filter((c) => c.id !== record.id)]);
}

export async function saveConversation(fields: ConversationFields): Promise<void> {
  const existing = records.get(fields.id) ?? (await loadConversation(fields.id));
  const now = Date.now();
  await saveRecord({ ...fields, createdAt: existing?.createdAt ?? now, updatedAt: existing?.updatedAt ?? now });
}

export async function touchConversation(id: string): Promise<void> {
  const record = await loadConversation(id);
  if (record) await saveRecord({ ...record, updatedAt: Date.now() });
}

export function saveConversationMessages(id: string, history: ModelMessage[]): void {
  messages.set(id, capped(history, MESSAGES_PER_CONVERSATION_LIMIT, { fromEnd: true }));
  scheduleWrite(messagesKey(id), () => messages.get(id));
}

export async function deleteConversation(id: string): Promise<void> {
  records.delete(id);
  messages.delete(id);
  removeEntry(recordKey(id));
  removeEntry(messagesKey(id));
  await writeIndex((current) => current.filter((c) => c.id !== id));
}
