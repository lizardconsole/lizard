"use client";

import { useState } from "react";
import type { AiStreamEvent, QuerySpec } from "@/lib/types";
import { request } from "@/lib/request";
import { Button as AsyncButton } from "@/components/button";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsControl, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useSignal } from "@/hooks/signal";
import { isAbortError } from "@/lib/errors";
import { config } from "@/config/client";

const FIX_SETTINGS_CONTROLS: Set<AiSettingsControl> = new Set(["temperature", "maxExplorationSteps"]);
const FIX_SETTINGS_PREF_KEY = "ai-fix-query-settings";
const FIX_DEFAULT_STEPS = 6;

export interface FixAiSettingsProps {
  prefKey: string;
  onChange(value: AiSettingsValue): void;
}

export function FixAiSettings({ prefKey, onChange }: FixAiSettingsProps) {
  return (
    <AiSettings
      prefKey={prefKey}
      defaults={{ maxExplorationSteps: FIX_DEFAULT_STEPS }}
      controls={FIX_SETTINGS_CONTROLS}
      explorationStepsCeiling={config.AI_PANEL_FIX_MAX_STEPS_CEILING}
      explorationStepsFloor={2}
      onChange={onChange}
    />
  );
}

export interface FixQueryButtonProps {
  title: string;
  query: QuerySpec;
  error: string;
  hasVariables?: boolean;
  onFixed(fixed: QuerySpec): void;
  onError?(message: string): void;
  settings: AiSettingsValue | undefined;
}

const DEFAULT_FIX_SETTINGS: AiSettingsValue = {
  autoDetectRelations: false,
  expandScope: false,
  maxExplorationSteps: FIX_DEFAULT_STEPS,
  temperature: 0,
};

export function FixQueryButton({
  title,
  query,
  error,
  hasVariables = false,
  onFixed,
  onError,
  settings: externalSettings,
}: FixQueryButtonProps) {
  const [fixing, setFixing] = useState(false);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [dbml, setDbml] = useState<string>("");
  const [ownSettings, setOwnSettings] = useState<AiSettingsValue>(DEFAULT_FIX_SETTINGS);
  const settings = externalSettings ?? ownSettings;
  const signal = useSignal();

  async function run() {
    setFixing(true);
    setTrace(INITIAL_TRACE);
    setDbml("");
    try {
      for await (const event of request.sse.post<AiStreamEvent<QuerySpec>>(
        "/api/ai/dashboard/fix-panel",
        {
          title,
          query,
          error,
          connections: query.connections,
          temperature: settings.temperature,
          maxExplorationSteps: Math.min(settings.maxExplorationSteps, config.AI_PANEL_FIX_MAX_STEPS_CEILING),
          autoDetectRelations: false,
          expandScope: false,
          hasVariables,
        },
        { signal: signal() },
      )) {
        if (event.type === "dbml") {
          setDbml((d) => (d ? `${d}\n\n${event.dbml}` : event.dbml));
          continue;
        }
        const label = traceLabelFor(event);
        if (label) {
          const stepDbml = "dbml" in event && typeof event.dbml === "string" ? event.dbml : undefined;
          if (stepDbml) setDbml((d) => (d ? `${d}\n\n${stepDbml}` : stepDbml));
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
        } else if (event.type === "plan") {
          onFixed(event.plan);
        } else if (event.type === "error") {
          onError?.(event.message);
        }
      }
    } catch (e) {
      if (!isAbortError(e)) onError?.(e instanceof Error ? e.message : "fix failed");
    } finally {
      setFixing(false);
    }
  }

  if (query.dialect === "mongo") return null;

  return (
    <div className="contents">
      <AsyncButton variant="secondary" size="sm" onClick={run} onCancel={signal.abort} cancelLabel="Stop">
        Fix with AI
      </AsyncButton>
      {!externalSettings && <FixAiSettings prefKey={FIX_SETTINGS_PREF_KEY} onChange={setOwnSettings} />}
      <AgentTrace steps={trace} dbml={dbml} running={fixing} className="order-first flex-1 min-w-0 text-left" />
    </div>
  );
}
