"use client";

import { useRef, useState } from "react";
import type { AiDashboardOutlineEvent, AiDashboardPanelEvent, DashboardOutline, DashboardPanelBrief } from "@/lib/types";
import { request } from "@/lib/request";
import { errorMessage, isAbortError } from "@/lib/errors";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { config } from "@/config/client";
import { queuedDraft, type GenerationDraft } from "./draft-export";

export interface GenerationRequest {
  prompt: string;
  connections: string[];
  schemas: string[] | undefined;
  wantsDateRange: boolean;
  maxExplorationSteps: number | undefined;
  temperature: number | undefined;
  autoDetectRelations: boolean | undefined;
}

interface PanelRun {
  outline: DashboardOutline;
  input: GenerationRequest;
  signal: AbortSignal;
}

const STOPPED = "Stopped.";

export function useDashboardGeneration() {
  const [outline, setOutline] = useState<DashboardOutline | null>(null);
  const [drafts, setDrafts] = useState<GenerationDraft[]>([]);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [dbml, setDbml] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [running, setRunning] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const lastRequest = useRef<GenerationRequest | null>(null);

  function patchDraft(id: string, patch: Partial<GenerationDraft>): void {
    setDrafts((current) => current.map((d) => (d.brief.id === id ? { ...d, ...patch } : d)));
  }

  function freshSignal(): AbortSignal {
    if (!controller.current || controller.current.signal.aborted) controller.current = new AbortController();
    return controller.current.signal;
  }

  function addDbml(text: string): void {
    setDbml((d) => (d ? `${d}\n\n${text}` : text));
  }

  function traceOutline(event: AiDashboardOutlineEvent): void {
    if (event.type === "dbml") return addDbml(event.dbml);
    if (event.type === "error") return setError(event.message);
    if (event.type === "outline") return;
    const label = traceLabelFor(event);
    if (!label) return;
    const stepDbml = "dbml" in event && typeof event.dbml === "string" ? event.dbml : undefined;
    if (stepDbml) addDbml(stepDbml);
    setTrace((t) =>
      appendTraceStep(t, {
        label,
        type: event.type,
        name: "name" in event ? event.name : undefined,
        input: "input" in event ? event.input : undefined,
        output: "output" in event ? event.output : undefined,
        dbml: stepDbml,
      }),
    );
  }

  async function runPanel(brief: DashboardPanelBrief, { outline, input, signal }: PanelRun): Promise<void> {
    if (signal.aborted) {
      patchDraft(brief.id, { status: "failed", message: STOPPED, activity: undefined });
      return;
    }
    patchDraft(brief.id, { status: "generating", message: undefined, activity: undefined });
    setRunning((n) => n + 1);
    try {
      for await (const event of request.sse.post<AiDashboardPanelEvent>(
        "/api/ai/dashboard/panel",
        {
          prompt: input.prompt,
          connections: input.connections,
          schemas: input.schemas,
          brief,
          variables: outline.variables,
          wantsDateRange: outline.wantsDateRange,
          maxExplorationSteps: input.maxExplorationSteps,
          temperature: input.temperature,
          autoDetectRelations: input.autoDetectRelations,
        },
        { signal },
      )) {
        if (event.type === "panel") {
          const { warning, ...panel } = event.panel;
          patchDraft(brief.id, { status: warning ? "warning" : "ok", panel, message: warning, activity: undefined });
          return;
        }
        if (event.type === "error") {
          patchDraft(brief.id, { status: "failed", message: event.message, activity: undefined });
          return;
        }
        if (event.type === "tool_call") patchDraft(brief.id, { activity: event.label });
      }
      patchDraft(brief.id, { status: "failed", message: "The panel stream ended without a result.", activity: undefined });
    } catch (e) {
      patchDraft(brief.id, { status: "failed", message: isAbortError(e) ? STOPPED : errorMessage(e), activity: undefined });
    } finally {
      setRunning((n) => n - 1);
    }
  }

  async function runPanels(briefs: DashboardPanelBrief[], run: PanelRun): Promise<void> {
    const queue = [...briefs];
    async function worker(): Promise<void> {
      for (let brief = queue.shift(); brief; brief = queue.shift()) await runPanel(brief, run);
    }
    const workers = Math.max(1, Math.min(config.LLM_DASHBOARD_PANEL_CONCURRENCY, queue.length));
    await Promise.all(Array.from({ length: workers }, worker));
  }

  async function generate(input: GenerationRequest): Promise<void> {
    controller.current?.abort();
    const signal = freshSignal();
    lastRequest.current = input;
    setOutline(null);
    setDrafts([]);
    setError(null);
    setTrace(INITIAL_TRACE);
    setDbml("");
    setPlanning(true);
    let planned: DashboardOutline | null = null;
    try {
      for await (const event of request.sse.post<AiDashboardOutlineEvent>(
        "/api/ai/dashboard/outline",
        {
          prompt: input.prompt,
          connections: input.connections,
          schemas: input.schemas,
          wantsDateRange: input.wantsDateRange,
          temperature: input.temperature,
        },
        { signal },
      )) {
        if (event.type === "outline") planned = event.outline;
        traceOutline(event);
      }
    } catch (e) {
      setError(isAbortError(e) ? STOPPED : errorMessage(e));
    } finally {
      setPlanning(false);
    }
    if (!planned) return;
    setOutline(planned);
    setDrafts(planned.panels.map(queuedDraft));
    await runPanels(planned.panels, { outline: planned, input, signal });
  }

  async function retry(id: string): Promise<void> {
    const input = lastRequest.current;
    const brief = outline?.panels.find((p) => p.id === id);
    if (!input || !outline || !brief) return;
    await runPanel(brief, { outline, input, signal: freshSignal() });
  }

  function stop(): void {
    controller.current?.abort();
  }

  function reset(): void {
    controller.current?.abort();
    setOutline(null);
    setDrafts([]);
    setError(null);
  }

  return {
    outline,
    drafts,
    trace,
    dbml,
    error,
    busy: planning || running > 0,
    planning,
    generate,
    retry,
    stop,
    reset,
  };
}
