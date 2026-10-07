import { randomUUID } from "node:crypto";
import type { ExportSpec } from "@/app/api/data/crud";
import { EXPORT_STREAM_TOKEN_TTL_SECONDS } from "@/config";

interface ClaimedExportStream {
  spec: ExportSpec;
  signal: AbortSignal;
}

interface ExportOutcome {
  cancelled: boolean;
  error?: unknown;
}

export type ExportStreamStatus = "pending" | "streaming" | "done" | "error" | "cancelled";

export interface ExportStreamProgress {
  status: ExportStreamStatus;
  rowCount: number;
  error: string | null;
}

interface ExportStream extends ExportStreamProgress {
  spec: ExportSpec;
  userId: string;
  controller: AbortController;
  expiresAt: number | null;
}

const streams = new Map<string, ExportStream>();

function ttlFromNow(): number {
  return Date.now() + EXPORT_STREAM_TOKEN_TTL_SECONDS * 1000;
}

function sweep(): void {
  const now = Date.now();
  for (const [token, entry] of streams) {
    if (entry.expiresAt !== null && entry.expiresAt <= now) streams.delete(token);
  }
}

function lookup(token: string, userId: string): ExportStream | null {
  sweep();
  const entry = streams.get(token);
  return entry && entry.userId === userId ? entry : null;
}

export function createExportStream(spec: ExportSpec, userId: string): string {
  sweep();
  const token = randomUUID();
  streams.set(token, {
    spec,
    userId,
    controller: new AbortController(),
    status: "pending",
    rowCount: 0,
    error: null,
    expiresAt: ttlFromNow(),
  });
  return token;
}

export function claimExportStream(token: string, userId: string): ClaimedExportStream | null {
  const entry = lookup(token, userId);
  if (!entry || entry.status !== "pending") return null;
  entry.status = "streaming";
  entry.expiresAt = null;
  return { spec: entry.spec, signal: entry.controller.signal };
}

export function reportExportProgress(token: string, rowCount: number): void {
  const entry = streams.get(token);
  if (entry) entry.rowCount = rowCount;
}

export function finishExportStream(token: string, outcome: ExportOutcome): void {
  const entry = streams.get(token);
  if (!entry) return;
  const { cancelled, error } = outcome;
  if (cancelled) entry.status = "cancelled";
  else if (error === undefined) entry.status = "done";
  else {
    entry.status = "error";
    entry.error = error instanceof Error ? error.message : String(error);
  }
  entry.expiresAt = ttlFromNow();
}

export function getExportStreamProgress(token: string, userId: string): ExportStreamProgress | null {
  const entry = lookup(token, userId);
  return entry ? { status: entry.status, rowCount: entry.rowCount, error: entry.error } : null;
}

export function cancelExportStream(token: string, userId: string): boolean {
  const entry = lookup(token, userId);
  if (!entry) return false;
  entry.controller.abort();
  if (entry.status === "pending") {
    entry.status = "cancelled";
    entry.expiresAt = ttlFromNow();
  }
  return true;
}
