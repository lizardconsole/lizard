"use client";

import { useCallback, useRef, useState as useReactState } from "react";
import type { Draft } from "immer";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useState } from "@/hooks/immer";
import {
  DOCTOR_PHASES,
  type AiDoctorEvent,
  type DoctorDescriptionFinding,
  type DoctorPhase,
  type DoctorRelationshipFinding,
  type DoctorScope,
  type DoctorTableFinding,
} from "@/lib/types";
import type { RelationshipSettingsValue } from "@/lib/ai/doctor-settings";
import { useConnectionSchemas } from "@/components/browse/hooks";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { useConnections } from "../../../hooks";
import { descriptionKey, relationshipKey, tableKey } from "./finding-rows";

export interface ApplySelection {
  tables?: DoctorTableFinding[];
  descriptions?: DoctorDescriptionFinding[];
  relationships?: DoctorRelationshipFinding[];
}

export interface ApplyResult {
  tables: number;
  descriptions: number;
  relationships: number;
}

export type ApplyFn = (selection: ApplySelection, signal: AbortSignal) => Promise<ApplyResult>;

export interface DoctorScanState {
  phases: DoctorPhase[];
  running: DoctorPhase[];
  scope: DoctorScope | null;
  done: Record<DoctorPhase, number>;
  completed: DoctorPhase[];
  rejected: number;
  reused: number;
  tables: DoctorTableFinding[];
  descriptions: DoctorDescriptionFinding[];
  relationships: DoctorRelationshipFinding[];
  warnings: string[];
  failures: string[];
  error: string | null;
  connectionNote: string | null;
}

export interface StartOptions {
  phases?: DoctorPhase[] | undefined;
  relabelAll?: boolean | undefined;
  describeAll?: boolean | undefined;
  fresh?: boolean | undefined;
  temperature?: number | undefined;
  relationships: RelationshipSettingsValue;
}

const EMPTY: DoctorScanState = {
  phases: [],
  running: [],
  scope: null,
  done: { labels: 0, descriptions: 0, relationships: 0 },
  completed: [],
  rejected: 0,
  reused: 0,
  tables: [],
  descriptions: [],
  relationships: [],
  warnings: [],
  failures: [],
  error: null,
  connectionNote: null,
};

function summarize(result: ApplyResult): string {
  const bits: string[] = [];
  if (result.tables) bits.push(`${result.tables} ${result.tables === 1 ? "label" : "labels"}`);
  if (result.descriptions) bits.push(`${result.descriptions} ${result.descriptions === 1 ? "description" : "descriptions"}`);
  if (result.relationships) {
    bits.push(`${result.relationships} ${result.relationships === 1 ? "relationship" : "relationships"}`);
  }
  return bits.length ? `Applied ${bits.join(" and ")}.` : "Nothing left to apply.";
}

export function useApplyFindings(connectionId: string): [Set<string>, ApplyFn] {
  const qc = useQueryClient();
  const [applied, setApplied] = useReactState<Set<string>>(new Set());

  const apply = useCallback(
    async ({ tables = [], descriptions = [], relationships = [] }: ApplySelection, signal: AbortSignal) => {
      const result = await request.post<ApplyResult>(
        "/api/ai/doctor/apply",
        {
          connectionId,
          descriptions,
          tables: tables.map((t) => ({
            schema: t.schema,
            table: t.table,
            label: t.label,
            tags: t.tags,
            note: t.note,
          })),
          relationships: relationships.map((r) => ({
            fromSchema: r.fromSchema,
            fromTable: r.fromTable,
            toSchema: r.toSchema,
            toTable: r.toTable,
            pairs: r.pairs,
            label: r.label,
            joinHint: r.joinHint,
          })),
        },
        { signal },
      );
      setApplied((prev) => {
        const next = new Set(prev);
        for (const t of tables) next.add(tableKey(t));
        for (const d of descriptions) next.add(descriptionKey(d));
        for (const r of relationships) next.add(relationshipKey(r));
        return next;
      });
      useConnections.invalidate(qc);
      useConnectionSchemas.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta"] });
      qc.invalidateQueries({ queryKey: ["table-meta"] });
      qc.invalidateQueries({ queryKey: ["connection-catalog"] });
      toast.success(summarize(result));
      return result;
    },
    [connectionId, qc],
  );

  return [applied, apply];
}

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
    case "descriptions":
      state.descriptions = mergeBy(state.descriptions, event.descriptions, descriptionKey);
      return;
    case "relationships":
      state.relationships = mergeBy(state.relationships, event.relationships, relationshipKey);
      return;
    case "batch_done":
      state.done[event.kind] += 1;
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
      state.done[event.kind] += 1;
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
    async ({
      phases = DOCTOR_PHASES,
      relabelAll = false,
      describeAll = false,
      fresh = false,
      temperature,
      relationships,
    }: StartOptions) => {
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
        for (const phase of phases) s.done[phase] = 0;
        if (phases.includes("labels")) {
          s.connectionNote = null;
          s.tables = [];
        }
        if (phases.includes("descriptions")) s.descriptions = [];
        if (phases.includes("relationships")) {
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
            describeAll,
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
