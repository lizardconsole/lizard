"use client";

import { useSyncExternalStore } from "react";
import type { ExportStreamProgress } from "@/lib/exports/streams";

export interface ActiveExportStream {
  token: string;
  filename: string;
  hidden: boolean;
  progress: ExportStreamProgress;
}

let streams: ActiveExportStream[] = [];
const listeners = new Set<() => void>();

function set(next: ActiveExportStream[]): void {
  streams = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useActiveExportStreams(): ActiveExportStream[] {
  return useSyncExternalStore(
    subscribe,
    () => streams,
    () => streams,
  );
}

export function isExportStreaming(progress: ExportStreamProgress): boolean {
  return progress.status === "pending" || progress.status === "streaming";
}

export function addExportStream(token: string, filename: string): void {
  set([...streams, { token, filename, hidden: false, progress: { status: "pending", rowCount: 0, error: null } }]);
}

export function updateExportStream(token: string, patch: Partial<Omit<ActiveExportStream, "token">>): void {
  set(streams.map((s) => (s.token === token ? { ...s, ...patch } : s)));
}

export function removeExportStream(token: string): void {
  set(streams.filter((s) => s.token !== token));
}
