"use client";

import { useCallback, useRef } from "react";
import type { Draft } from "immer";
import { useState } from "@/hooks/immer";
import {
  DOCTOR_PHASES,
  type AiDoctorEvent,
  type DoctorPhase,
  type DoctorRelationshipFinding,
  type DoctorScope,
  type DoctorTableFinding,
} from "@/lib/types";
import type { RelationshipSettingsValue } from "@/lib/ai/doctor-settings";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { relationshipKey, tableKey } from "./finding-rows";

export interface DoctorScanState {
  running: DoctorPhase[];
  scope: DoctorScope | null;
  labelsDone: number;
  relationshipsDone: number;
  completed: DoctorPhase[];
  lastFinished: DoctorPhase | null;
  rejected: number;
  tables: DoctorTableFinding[];
  relationships: DoctorRelationshipFinding[];
  warnings: string[];
  error: string | null;
  connectionNote: string | null;
}

export interface StartOptions {
  phases?: DoctorPhase[] | undefined;
  relabelAll?: boolean | undefined;
  temperature?: number | undefined;
  relationships: RelationshipSettingsValue;
}

export interface UseDoctorScanOptions {
  onPhaseComplete?: (phase: DoctorPhase, state: DoctorScanState) => void;
}

const EMPTY: DoctorScanState = {
  running: [],
  scope: null,
  labelsDone: 0,
  relationshipsDone: 0,
  completed: [],
  lastFinished: null,
  rejected: 0,
  tables: [],
  relationships: [],
  warnings: [],
  error: null,
  connectionNote: null,
};

function mergeBy<T>(existing: T[], incoming: T[], key: (item: T) => string): T[] {
  const seen = new Set(existing.map(key));
  return [...existing, ...incoming.filter((item) => !seen.has(key(item)))];
}

function reduce(state: Draft<DoctorScanState>, event: AiDoctorEvent): void {
  switch (event.type) {
    case "scope":
      state.scope = event.scope;
      return;
    case "tables":
      state.labelsDone += 1;
      state.tables = mergeBy(state.tables, event.tables, tableKey);
      return;
    case "relationships":
      state.relationshipsDone += 1;
      state.relationships = mergeBy(state.relationships, event.relationships, relationshipKey);
      return;
    case "rejected":
      state.rejected += event.count;
      return;
    case "connection_note":
      state.connectionNote = event.note;
      return;
    case "batch_error":
      if (event.kind === "labels") state.labelsDone += 1;
      if (event.kind === "relationships") state.relationshipsDone += 1;
      state.warnings.push(event.message);
      return;
    case "phase_done":
      state.running = state.running.filter((p) => p !== event.phase);
      if (!state.completed.includes(event.phase)) state.completed.push(event.phase);
      state.lastFinished = event.phase;
      return;
    case "error":
      state.error = event.message;
      state.running = [];
      return;
    case "done":
      state.running = [];
      return;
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
    setState((s) => {
      s.running = [];
    });
  }, []);

  const start = useCallback(
    async ({ phases = DOCTOR_PHASES, relabelAll = false, temperature, relationships }: StartOptions) => {
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      const id = (runId.current += 1);
      const current = () => runId.current === id;

      const latestState: DoctorScanState = {
        running: [...phases],
        error: null,
        warnings: [],
        scope: null,
        lastFinished: null,
        labelsDone: 0,
        relationshipsDone: 0,
        rejected: 0,
        tables: [],
        relationships: [],
        connectionNote: null,
        completed: state.completed.filter((p) => !phases.includes(p)),
      };

      setState((s) => {
        s.running = phases;
        s.error = null;
        s.warnings = [];
        s.scope = null;
        s.lastFinished = null;
        if (phases.includes("labels")) {
          s.labelsDone = 0;
          s.connectionNote = null;
          s.tables = [];
        }
        if (phases.includes("relationships")) {
          s.relationshipsDone = 0;
          s.relationships = [];
          s.rejected = 0;
        }
        s.completed = s.completed.filter((p) => !phases.includes(p));
      });
      try {
        const events = request.sse.post<AiDoctorEvent>(
          "/api/ai/doctor",
          {
            connectionId,
            phases,
            relabelAll,
            temperature,
            relationshipSteps: relationships.relationshipSteps,
            sampleRows: relationships.sampleRows,
            minMatchRatio: relationships.minMatchPercent / 100,
          },
          { signal: ac.signal },
        );
        for await (const event of events) {
          if (!current()) return;
          setState((s) => reduce(s, event));
          reduce(latestState as Draft<DoctorScanState>, event);
          if (event.type === "phase_done") onPhaseComplete.current?.(event.phase, latestState);
        }
      } catch (e) {
        if (current() && !isAbortError(e)) {
          setState((s) => {
            s.running = [];
            s.error = e instanceof Error ? e.message : String(e);
          });
        }
      } finally {
        if (controller.current === ac) controller.current = null;
        if (current())
          setState((s) => {
            s.running = [];
          });
      }
    },
    [connectionId],
  );

  const isRunning = (phase: DoctorPhase) => state.running.includes(phase);

  return { ...state, start, stop, isRunning, busy: state.running.length > 0 };
}

export type DoctorScan = ReturnType<typeof useDoctorScan>;
