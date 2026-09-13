"use client";

import { useCallback, useRef, useState } from "react";
import {
  DOCTOR_PHASES,
  type AiDoctorEvent,
  type DoctorPhase,
  type DoctorRelationshipFinding,
  type DoctorScope,
  type DoctorTableFinding,
} from "@/lib/types";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { relationshipKey, tableKey } from "./finding-rows";

export interface DoctorScanState {
  running: DoctorPhase[];
  scope: DoctorScope | null;
  labelsDone: number;
  relationshipsDone: number;
  completed: DoctorPhase[];
  tables: DoctorTableFinding[];
  relationships: DoctorRelationshipFinding[];
  warnings: string[];
  error: string | null;
}

export interface StartOptions {
  phases?: DoctorPhase[];
  relabelAll?: boolean;
}

export interface UseDoctorScanOptions {
  onPhaseComplete?: (phase: DoctorPhase) => void;
}

const EMPTY: DoctorScanState = {
  running: [],
  scope: null,
  labelsDone: 0,
  relationshipsDone: 0,
  completed: [],
  tables: [],
  relationships: [],
  warnings: [],
  error: null,
};

function mergeBy<T>(existing: T[], incoming: T[], key: (item: T) => string): T[] {
  const seen = new Set(existing.map(key));
  return [...existing, ...incoming.filter((item) => !seen.has(key(item)))];
}

function reduce(state: DoctorScanState, event: AiDoctorEvent): DoctorScanState {
  switch (event.type) {
    case "scope":
      return { ...state, scope: event.scope };
    case "tables":
      return {
        ...state,
        labelsDone: state.labelsDone + 1,
        tables: mergeBy(state.tables, event.tables, tableKey),
      };
    case "relationships":
      return {
        ...state,
        relationshipsDone: state.relationshipsDone + 1,
        relationships: mergeBy(state.relationships, event.relationships, relationshipKey),
      };
    case "batch_error":
      return {
        ...state,
        labelsDone: state.labelsDone + (event.kind === "labels" ? 1 : 0),
        relationshipsDone: state.relationshipsDone + (event.kind === "relationships" ? 1 : 0),
        warnings: [...state.warnings, event.message],
      };
    case "phase_done":
      return {
        ...state,
        running: state.running.filter((p) => p !== event.phase),
        completed: state.completed.includes(event.phase) ? state.completed : [...state.completed, event.phase],
      };
    case "error":
      return { ...state, error: event.message, running: [] };
    case "done":
      return { ...state, running: [] };
    default:
      return state;
  }
}

export function useDoctorScan(connectionId: string, options: UseDoctorScanOptions = {}) {
  const [state, setState] = useState<DoctorScanState>(EMPTY);
  const controller = useRef<AbortController | null>(null);
  const runId = useRef(0);
  const onPhaseComplete = useRef(options.onPhaseComplete);
  onPhaseComplete.current = options.onPhaseComplete;

  const stop = useCallback(() => {
    runId.current += 1;
    controller.current?.abort();
    controller.current = null;
    setState((s) => ({ ...s, running: [] }));
  }, []);

  const start = useCallback(
    async ({ phases = DOCTOR_PHASES, relabelAll = false }: StartOptions = {}) => {
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      const id = (runId.current += 1);
      const current = () => runId.current === id;

      setState((s) => ({
        ...s,
        running: phases,
        error: null,
        warnings: [],
        scope: null,
        labelsDone: phases.includes("labels") ? 0 : s.labelsDone,
        relationshipsDone: phases.includes("relationships") ? 0 : s.relationshipsDone,
        completed: s.completed.filter((p) => !phases.includes(p)),
      }));
      try {
        const events = request.sse.post<AiDoctorEvent>(
          "/api/ai/doctor",
          { connectionId, phases, relabelAll },
          { signal: ac.signal },
        );
        for await (const event of events) {
          if (!current()) return;
          setState((s) => reduce(s, event));
          if (event.type === "phase_done") onPhaseComplete.current?.(event.phase);
        }
      } catch (e) {
        if (current() && !isAbortError(e)) {
          setState((s) => ({ ...s, running: [], error: e instanceof Error ? e.message : String(e) }));
        }
      } finally {
        if (controller.current === ac) controller.current = null;
        if (current()) setState((s) => ({ ...s, running: [] }));
      }
    },
    [connectionId],
  );

  const isRunning = (phase: DoctorPhase) => state.running.includes(phase);

  return { ...state, start, stop, isRunning, busy: state.running.length > 0 };
}

export type DoctorScan = ReturnType<typeof useDoctorScan>;
