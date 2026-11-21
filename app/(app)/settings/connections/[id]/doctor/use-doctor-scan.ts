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
  phases: DoctorPhase[];
  running: DoctorPhase[];
  scope: DoctorScope | null;
  labelsDone: number;
  relationshipsDone: number;
  completed: DoctorPhase[];
  rejected: number;
  reused: number;
  tables: DoctorTableFinding[];
  relationships: DoctorRelationshipFinding[];
  warnings: string[];
  failures: string[];
  error: string | null;
  connectionNote: string | null;
}

export interface StartOptions {
  phases?: DoctorPhase[] | undefined;
  relabelAll?: boolean | undefined;
  fresh?: boolean | undefined;
  temperature?: number | undefined;
  relationships: RelationshipSettingsValue;
}

const EMPTY: DoctorScanState = {
  phases: [],
  running: [],
  scope: null,
  labelsDone: 0,
  relationshipsDone: 0,
  completed: [],
  rejected: 0,
  reused: 0,
  tables: [],
  relationships: [],
  warnings: [],
  failures: [],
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
      state.tables = mergeBy(state.tables, event.tables, tableKey);
      return;
    case "relationships":
      state.relationships = mergeBy(state.relationships, event.relationships, relationshipKey);
      return;
    case "batch_done":
      if (event.kind === "labels") state.labelsDone += 1;
      if (event.kind === "relationships") state.relationshipsDone += 1;
      return;
    case "rejected":
      state.rejected += event.count;
      return;
    case "connection_note":
      state.connectionNote = event.note;
      return;
    case "batch_reused":
      state.reused += 1;
      return;
    case "warning":
      state.warnings.push(event.message);
      return;
    case "batch_error":
      if (event.kind === "labels") state.labelsDone += 1;
      if (event.kind === "relationships") state.relationshipsDone += 1;
      state.failures.push(event.message);
      return;
    case "phase_done":
      state.running = state.running.filter((p) => p !== event.phase);
      if (!state.completed.includes(event.phase)) state.completed.push(event.phase);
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

export function useDoctorScan(connectionId: string) {
  const [state, setState] = useState<DoctorScanState>(EMPTY);
  const controller = useRef<AbortController | null>(null);
  const runId = useRef(0);

  const stop = useCallback(() => {
    runId.current += 1;
    controller.current?.abort();
    controller.current = null;
    setState((s) => {
      s.running = [];
    });
  }, []);

  const start = useCallback(
    async ({ phases = DOCTOR_PHASES, relabelAll = false, fresh = false, temperature, relationships }: StartOptions) => {
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      const id = (runId.current += 1);
      const current = () => runId.current === id;

      setState((s) => {
        s.phases = phases;
        s.running = phases;
        s.error = null;
        s.warnings = [];
        s.failures = [];
        s.reused = 0;
        s.scope = null;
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
            fresh,
            temperature,
            sampleRows: relationships.sampleRows,
            minMatchRatio: relationships.minMatchPercent / 100,
          },
          { signal: ac.signal },
        );
        for await (const event of events) {
          if (!current()) return;
          setState((s) => reduce(s, event));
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
