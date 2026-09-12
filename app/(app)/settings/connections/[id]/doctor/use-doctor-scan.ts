"use client";

import { useCallback, useRef, useState } from "react";
import type { AiDoctorEvent, DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { isAbortError } from "@/lib/errors";

export interface DoctorScopeState {
  tables: number;
  schemas: string[];
  batches: number;
}

export interface DoctorScanState {
  running: boolean;
  scope: DoctorScopeState | null;
  labelsDone: number;
  relationshipsDone: number;
  tables: DoctorTableFinding[];
  relationships: DoctorRelationshipFinding[];
  warnings: string[];
  error: string | null;
  finished: boolean;
}

const EMPTY: DoctorScanState = {
  running: false,
  scope: null,
  labelsDone: 0,
  relationshipsDone: 0,
  tables: [],
  relationships: [],
  warnings: [],
  error: null,
  finished: false,
};

async function* readEvents(connectionId: string, signal: AbortSignal): AsyncGenerator<AiDoctorEvent> {
  const res = await fetch("/api/ai/doctor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ connectionId }),
    signal,
  });
  if (!res.ok || !res.body) {
    const failed = await res.json().catch(() => ({}));
    yield { type: "error", message: failed.error ?? "Request failed" };
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const line = frame.split("\n").find((l) => l.startsWith("data: "));
      if (line) yield JSON.parse(line.slice(6)) as AiDoctorEvent;
    }
  }
}

function reduce(state: DoctorScanState, event: AiDoctorEvent): DoctorScanState {
  switch (event.type) {
    case "scope":
      return { ...state, scope: { tables: event.tables, schemas: event.schemas, batches: event.batches } };
    case "tables":
      return { ...state, labelsDone: state.labelsDone + 1, tables: [...state.tables, ...event.tables] };
    case "relationships":
      return {
        ...state,
        relationshipsDone: state.relationshipsDone + 1,
        relationships: [...state.relationships, ...event.relationships],
      };
    case "batch_error":
      return {
        ...state,
        labelsDone: state.labelsDone + (event.kind === "labels" ? 1 : 0),
        relationshipsDone: state.relationshipsDone + (event.kind === "relationships" ? 1 : 0),
        warnings: [...state.warnings, event.message],
      };
    case "error":
      return { ...state, error: event.message };
    case "done":
      return { ...state, running: false, finished: true };
    default:
      return state;
  }
}

export function useDoctorScan(connectionId: string) {
  const [state, setState] = useState<DoctorScanState>(EMPTY);
  const controller = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setState((s) => ({ ...s, running: false }));
  }, []);

  const start = useCallback(async () => {
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setState({ ...EMPTY, running: true });
    try {
      for await (const event of readEvents(connectionId, ac.signal)) {
        setState((s) => reduce(s, event));
      }
    } catch (e) {
      if (!isAbortError(e)) {
        setState((s) => ({ ...s, running: false, error: e instanceof Error ? e.message : String(e) }));
      }
    } finally {
      if (controller.current === ac) controller.current = null;
      setState((s) => ({ ...s, running: false }));
    }
  }, [connectionId]);

  return { ...state, start, stop };
}
