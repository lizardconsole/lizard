"use client";

import { useState } from "react";
import type { AiStreamEvent, QuerySpec } from "@/lib/types";
import { request } from "@/lib/request";
import { Button as AsyncButton } from "@/components/button";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsControl, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useSignal } from "@/hooks/use-signal";
import { isAbortError } from "@/lib/errors";
import { config } from "@/config/client";

const FIX_SETTINGS_CONTROLS: Set<AiSettingsControl> = new Set(["temperature", "maxExplorationSteps"]);
const FIX_SETTINGS_PREF_KEY = "ai-fix-query-settings";
const FIX_STEPS_CEILING = 16;

export interface FixQueryButtonProps {
  title: string;
  query: QuerySpec;
  error: string;
  onFixed: (fixed: QuerySpec) => void;
  onError?: (message: string) => void;
  // When the caller already shows its own AiSettings control (e.g. one
  // shared with a "Generate"/"Run" action alongside this button), pass its
  // value here instead of letting this button render a second, disconnected
  // one for the same fix call.
  settings?: AiSettingsValue;
}

const DEFAULT_FIX_SETTINGS: AiSettingsValue = {
  autoDetectRelations: false,
  expandScope: false,
  maxExplorationSteps: config.AI_MAX_EXPLORATION_STEPS,
  temperature: 0,
};

export function FixQueryButton({
  title,
  query,
  error,
  onFixed,
  onError,
  settings: externalSettings,
}: FixQueryButtonProps) {
  const [fixing, setFixing] = useState(false);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [ownSettings, setOwnSettings] = useState<AiSettingsValue>(DEFAULT_FIX_SETTINGS);
  const settings = externalSettings ?? ownSettings;
  const signal = useSignal();

  async function run() {
    setFixing(true);
    setTrace(INITIAL_TRACE);
    try {
      for await (const event of request.sse<AiStreamEvent<QuerySpec>>(
        "/api/ai/dashboard/fix-panel",
        {
          title,
          query,
          error,
          connections: query.connections,
          temperature: settings.temperature,
          maxExplorationSteps: settings.maxExplorationSteps,
        },
        { signal: signal() },
      )) {
        const label = traceLabelFor(event);
        if (label) {
          setTrace((t) => appendTraceStep(t, label));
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

  return (
    <div className="contents">
      <AsyncButton variant="secondary" size="sm" onClick={run} onCancel={signal.abort} cancelLabel="Stop">
        Fix with AI
      </AsyncButton>
      {!externalSettings && (
        <AiSettings
          prefKey={FIX_SETTINGS_PREF_KEY}
          controls={FIX_SETTINGS_CONTROLS}
          explorationStepsCeiling={FIX_STEPS_CEILING}
          onChange={setOwnSettings}
        />
      )}
      <AgentTrace steps={trace} running={fixing} className="order-first flex-1 min-w-0 text-left" />
    </div>
  );
}
