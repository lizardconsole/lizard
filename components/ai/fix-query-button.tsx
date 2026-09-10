"use client";

import { useState } from "react";
import type { QuerySpec } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { stream } from "@/components/ai/ai-stream";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsControl, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useSignal } from "@/hooks/use-signal";
import { isAbortError } from "@/lib/errors";

const FIX_SETTINGS_CONTROLS: Set<AiSettingsControl> = new Set(["temperature", "maxExplorationSteps"]);
const FIX_SETTINGS_PREF_KEY = "ai-fix-query-settings";
const FIX_STEPS_CEILING = 16;

export interface FixQueryButtonProps {
  title: string;
  query: QuerySpec;
  error: string;
  onFixed: (fixed: QuerySpec) => void;
  onError?: (message: string) => void;
}

export function FixQueryButton({ title, query, error, onFixed, onError }: FixQueryButtonProps) {
  const [fixing, setFixing] = useState(false);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [settings, setSettings] = useState<AiSettingsValue>();
  const signal = useSignal();

  async function run() {
    setFixing(true);
    setTrace(INITIAL_TRACE);
    try {
      for await (const event of stream<QuerySpec>(
        "/api/ai/dashboard/fix-panel",
        {
          title,
          query,
          error,
          connections: query.connections,
          temperature: settings?.temperature,
          maxExplorationSteps: settings?.maxExplorationSteps,
        },
        signal(),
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
      <Button variant="secondary" size="sm" disabled={fixing} onClick={run}>
        {fixing ? "Fixing…" : "Fix with AI"}
      </Button>
      <AiSettings
        prefKey={FIX_SETTINGS_PREF_KEY}
        controls={FIX_SETTINGS_CONTROLS}
        explorationStepsCeiling={FIX_STEPS_CEILING}
        onChange={setSettings}
      />
      <AgentTrace steps={trace} running={fixing} className="basis-full" />
    </div>
  );
}
