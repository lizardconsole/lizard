"use client";

import { useEffect, useRef, useState as useReactState } from "react";
import type { Draft } from "immer";
import { useState } from "@/hooks/immer";
import { useSignal } from "@/hooks/signal";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import type { CoveredIndexSuggestion, IndexDoctorConnection, IndexDoctorEvent, IndexSuggestion } from "@/lib/types";

const DOCTOR_URL = "/api/ai/index-doctor";

export type ConnectionAnalysis =
  | { status: "pending"; done: number; total: number | null }
  | {
      status: "done";
      suggestions: IndexSuggestion[];
      covered: CoveredIndexSuggestion[];
      failedBatches: number;
      totalBatches: number;
    }
  | { status: "error"; message: string };

export interface IndexDoctorState {
  running: boolean;
  connections: IndexDoctorConnection[] | null;
  results: Record<string, ConnectionAnalysis>;
  error: string | null;
}

const EMPTY: IndexDoctorState = { running: false, connections: null, results: {}, error: null };

function reduce(state: Draft<IndexDoctorState>, event: IndexDoctorEvent): void {
  switch (event.type) {
    case "plan":
      state.connections = event.connections;
      for (const conn of event.connections) {
        if (!conn.unsupportedReason) state.results[conn.name] = { status: "pending", done: 0, total: null };
      }
      return;
    case "progress":
      if (state.results[event.connection]?.status === "pending") {
        state.results[event.connection] = { status: "pending", done: event.done, total: event.total };
      }
      return;
    case "suggestions":
      state.results[event.connection] = {
        status: "done",
        suggestions: event.suggestions,
        covered: event.covered,
        failedBatches: event.failedBatches,
        totalBatches: event.totalBatches,
      };
      return;
    case "connection_error":
      state.results[event.connection] = { status: "error", message: event.message };
      return;
    case "error":
      state.error = event.message;
      return;
    case "done":
      state.running = false;
      return;
  }
}

function cacheKey(dashboardId: string): string {
  return `index-doctor:${dashboardId}`;
}

export function useIndexDoctor(dashboardId: string) {
  const [state, update] = useState<IndexDoctorState>(EMPTY);
  const [restoring, setRestoring] = useReactState(true);
  const scanSignal = useSignal();
  const unsaved = useRef(false);

  useEffect(() => {
    if (!unsaved.current || state.running || state.connections === null) return;
    unsaved.current = false;
    void request.cache.put(cacheKey(dashboardId), state).catch(() => {});
  }, [dashboardId, state]);

  async function run() {
    const signal = scanSignal();
    update((draft) => {
      Object.assign(draft, EMPTY, { running: true, results: {} });
    });
    try {
      for await (const event of request.sse.post<IndexDoctorEvent>(DOCTOR_URL, { dashboardId }, { signal })) {
        update((draft) => reduce(draft, event));
      }
    } catch (e) {
      if (!isAbortError(e)) {
        update((draft) => {
          draft.error = e instanceof Error ? e.message : String(e);
        });
      }
    } finally {
      if (!signal.aborted) {
        unsaved.current = true;
        update((draft) => {
          draft.running = false;
          for (const [name, result] of Object.entries(draft.results)) {
            if (result.status === "pending") draft.results[name] = { status: "error", message: "The analysis stopped before finishing." };
          }
        });
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    setRestoring(true);
    request.cache
      .get<IndexDoctorState>(cacheKey(dashboardId), { signal: controller.signal })
      .catch(() => null)
      .then((cached) => {
        if (controller.signal.aborted) return;
        setRestoring(false);
        if (cached?.connections) update((draft) => Object.assign(draft, cached, { running: false }));
        else void run();
      });
    return () => controller.abort();
  }, [dashboardId]);

  return { state, restoring, run, cancel: scanSignal.abort };
}
