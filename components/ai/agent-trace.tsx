"use client";

import { useState, type ComponentProps } from "react";
import { Maximize2, Loader2 } from "lucide-react";
import type { AiStreamEvent } from "@/lib/types";
import { Dialog } from "@/components/dialog";

export interface TraceStep {
  label: string;
}

const PHASE_LABEL: Record<string, string> = {
  exploring: "Exploring schema…",
  planning: "Writing SQL…",
  validating: "Checking queries…",
  executing: "Running query…",
};

/** The first thing to show, before the server's own first event arrives. */
export const INITIAL_TRACE: TraceStep[] = [{ label: PHASE_LABEL.exploring }];

export function traceLabelFor(event: AiStreamEvent<unknown>): string | null {
  if (event.type === "phase") return PHASE_LABEL[event.phase] ?? event.phase;
  if (event.type === "tool_call") return event.label;
  if (event.type === "tool_result") return `→ ${event.summary}`;
  return null;
}

/** Appends a step, collapsing an immediate repeat of the same label. */
export function appendTraceStep(steps: TraceStep[] | undefined, label: string): TraceStep[] {
  const current = steps ?? [];
  if (current.at(-1)?.label === label) return current;
  return [...current, { label }];
}

export interface AgentTraceProps {
  steps: TraceStep[] | undefined;
  running?: boolean;
  className?: ComponentProps<"div">["className"];
}

export function AgentTrace({ steps, running, className }: AgentTraceProps) {
  const [open, setOpen] = useState(false);
  if (!steps || steps.length === 0) return null;

  return (
    <div className={className} style={{ color: "var(--muted-foreground)" }}>
      <button
        type="button"
        className="flex items-center gap-1.5 text-[12.5px] opacity-80 hover:opacity-100"
        onClick={() => setOpen(true)}
      >
        {running ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <Maximize2 className="size-3 shrink-0" />}
        <span className="truncate">{steps.at(-1)?.label}</span>
        {steps.length > 1 && (
          <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
            · {steps.length} steps
          </span>
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title="Agent trace" size="md">
        <ul className="space-y-1 text-[12.5px]">
          {steps.map((step, i) => (
            <li key={i} className="opacity-80">
              · {step.label}
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}
