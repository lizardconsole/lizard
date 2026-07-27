import type { QueryResult, QueryTarget, SqlDialect } from "./query";

// Chart forms suggestCharts() (lib/charts/suggest.ts) can actually produce —
// what chartTypeHint below is allowed to pick from. Single source of truth:
// reused by the submit_plan zod schema (app/api/ai/index.ts) and its prompt
// text, so the model's allowed values can't drift from what the heuristic
// (and turn-view.tsx's chart-type switcher) actually understands.
export const CHART_TYPE_HINTS = ["stat", "line", "area", "bar", "pie", "table"] as const;
export type ChartTypeHint = (typeof CHART_TYPE_HINTS)[number];

export interface AiQueryPlan {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
  explanation: string;
  // Model's best guess at how to visualize the result (e.g. "top N" → bar,
  // "trend" → line) — a tiebreaker only. The model never sees the actual
  // result values, so suggestCharts() still owns picking xField/yFields from
  // the real data; a wrong/hallucinated hint just falls back to the
  // heuristic's own top suggestion instead of breaking the chart.
  chartTypeHint: ChartTypeHint | null;
}

// Progress events emitted by the on-demand planning agent (lib/ai/agent.ts)
// while it explores the catalog and settles on a plan of type TPlan. Shared
// verbatim between server (lib/ai/agent.ts, the /api/ai/query route) and
// client (app/explore/ai/ai-tab.tsx) so the wire format only has one
// definition.
export type AiAgentEvent<TPlan> =
  | { type: "phase"; phase: "exploring" | "planning" }
  | { type: "tool_call"; id: string; name: string; label: string }
  | { type: "tool_result"; id: string; name: string; summary: string }
  | { type: "plan"; plan: TPlan }
  | { type: "error"; message: string };

// The full event stream /api/ai/query sends: the agent's own events plus the
// route's post-plan execution events (also SSE, also consumed by AiTab).
export type AiQueryEvent =
  | AiAgentEvent<AiQueryPlan>
  | { type: "phase"; phase: "executing" }
  | { type: "result"; result: QueryResult }
  | { type: "done" };
