"use client";

// The AI's live progress: what it's doing right now, expandable into
// everything it has done so far. Shared by both AI entry points — Ask AI and
// prompt-to-chart — which stream the same events (see lib/types/ai.ts), so the
// two shouldn't have drifted into showing them differently.
//
// Collapsed to a single line by default. The planning agent can take a minute
// exploring the schema, and the useful signal in that minute is "it's on
// something, and here's what" — the full timeline matters afterwards, when
// someone is working out why it wrote the SQL it wrote.
import { useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import type { AiStreamEvent } from "@/lib/types";

export interface TraceStep {
  label: string;
}

const PHASE_LABEL: Record<string, string> = {
  exploring: "Exploring schema…",
  planning: "Writing SQL…",
  executing: "Running query…",
};

/** The first thing to show, before the server's own first event arrives. */
export const INITIAL_TRACE: TraceStep[] = [{ label: PHASE_LABEL.exploring }];

/**
 * The timeline entry an event contributes, or null for events that carry data
 * rather than progress (the plan, the result). Phase changes and tool calls
 * both land in one chronological list, so there's a single "last line" to show
 * collapsed and a single list to expand.
 */
export function traceLabelFor(event: AiStreamEvent<unknown>): string | null {
  if (event.type === "phase") return PHASE_LABEL[event.phase] ?? event.phase;
  if (event.type === "tool_call") return event.label;
  return null;
}

/** Appends a step, collapsing an immediate repeat of the same label. */
export function appendTraceStep(steps: TraceStep[] | undefined, label: string): TraceStep[] {
  const current = steps ?? [];
  if (current[current.length - 1]?.label === label) return current;
  return [...current, { label }];
}

export function AgentTrace({
  steps,
  running,
  className,
}: {
  steps: TraceStep[] | undefined;
  running?: boolean;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!steps || steps.length === 0) return null;

  return (
    <div className={className} style={{ color: "var(--muted-foreground)" }}>
      <button
        type="button"
        className="flex items-center gap-1.5 text-[12.5px] opacity-80 hover:opacity-100"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <ChevronRight className={`size-3 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} />
        {running && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
        <span className="truncate">{steps[steps.length - 1].label}</span>
      </button>
      {expanded && (
        <ul className="space-y-0.5 pl-4 mt-1 text-[12.5px]" style={{ borderLeft: "2px solid var(--border)" }}>
          {steps.map((step, i) => (
            <li key={i} className="opacity-80">
              · {step.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
