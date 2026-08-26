import type { ModelMessage } from "ai";
import type { QueryResult, QueryTarget, SqlDialect } from "./query";
import {
  CHART_TYPES,
  type AiHintableChartType,
  type BlockSpec,
  type ChartType,
  type DashboardVariable,
} from "./dashboard";
import type { PanelPosition } from "@/lib/dashboard-layout";

// Chart forms suggestCharts() (lib/charts/suggest.ts) can actually produce,
// plus the always-available table view — what chartTypeHints/chartType below
// are allowed to pick from. Derived from CHART_TYPES' aiHint flag (the single
// source of truth, in ./dashboard.ts) rather than listed again here, and
// reused by both the submit_plan and prompt-to-chart zod schemas
// (app/api/ai/index.ts) and their prompt text, so the model's allowed values
// can't drift from what the heuristic (and turn-view.tsx's chart-type
// switcher) actually understands.
export const CHART_TYPE_HINTS = [
  ...(Object.keys(CHART_TYPES) as ChartType[]).filter((t): t is AiHintableChartType => CHART_TYPES[t].aiHint),
  "table",
] as const;
export type ChartTypeHint = (typeof CHART_TYPE_HINTS)[number];

// What the planning prompt actually reads about a variable (see
// formatVariableRules in app/api/ai/index.ts) — name/label/type plus either
// value or from/to. Deliberately not DashboardVariable: that's a
// discriminated union with per-type fields (e.g. a select's source) the
// prompt never looks at, and every caller of planQuery/planChart only ever
// has this flatter shape (its own request body's zod schema) to send.
export interface AiPromptVariable {
  name: string;
  label: string;
  type: string;
  value?: string;
  from?: string;
  to?: string;
}

export interface AiQueryPlan {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
  explanation: string;
  chartTypeHints: ChartTypeHint[];
  xField?: string | null;
  yFields?: string[];
  seriesField?: string | null;
}

// What planQuery/planChart (app/api/ai/index.ts) return once their generator
// completes — named so route handlers can annotate the `yield*` destructure
// directly instead of letting it fall out of generic inference.
export interface PlanQueryResult {
  plan: AiQueryPlan;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

export interface PlanChartResult {
  spec: BlockSpec;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

// What planDashboard (app/api/ai/dashboard/plan.ts) converts its flat model
// plan into — real BlockSpecs, positioned on the 12-col grid (lib/dashboard-
// layout.ts's packPanels), and real DashboardVariables. The same shapes
// app/(app)/dashboards/[id]/grid-view.tsx and lib/dashboard-export.ts's
// DashboardExport already work with.
export interface AiDashboardPanelPlan extends PanelPosition {
  spec: BlockSpec;
  // Set when this panel still fails to execute after the validate-and-fix
  // pass (app/api/ai/dashboard/fix-panel.ts) — surfaced in the summary so a
  // still-broken panel isn't silently included.
  validationWarning?: string;
}

export interface AiDashboardPlan {
  name: string;
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  wantsDateRange: boolean;
  // Same as AiDashboardPanelPlan.validationWarning, for a query-backed
  // variable's own source SQL.
  variableWarnings?: { name: string; error: string }[];
}

export interface PlanDashboardResult {
  plan: AiDashboardPlan;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

// Progress events emitted by the on-demand planning agent (lib/ai/agent.ts)
// while it explores the catalog and settles on a plan of type TPlan. Shared
// verbatim between server (lib/ai/agent.ts, the /api/ai/query route) and
// client (app/(app)/ai/use-ai-conversation.ts) so the wire format only has
// one definition.
export type AiAgentEvent<TPlan> =
  | { type: "phase"; phase: "exploring" | "planning" }
  | { type: "tool_call"; id: string; name: string; label: string }
  | { type: "tool_result"; id: string; name: string; summary: string }
  | { type: "plan"; plan: TPlan }
  | { type: "error"; message: string };

// What an AI route sends over SSE: the planning agent's own progress, plus the
// execution events the route adds once the plan is settled. Both AI entry
// points — Ask AI and prompt-to-chart — emit this same envelope, differing only
// in what their plan is, so one client renderer (components/ai/agent-trace.tsx)
// and one stream reader (components/ai/ai-stream.ts) serve both.
export type AiStreamEvent<TPlan> =
  | AiAgentEvent<TPlan>
  | { type: "phase"; phase: "executing" }
  | { type: "result"; result: QueryResult }
  // The settled conversation so far (question + tool exploration + the
  // resolved plan), opaque to the client — round-tripped as `conversation`
  // on the next /api/ai/query call so a follow-up question keeps model
  // context. Only ai/query/route.ts ever emits this; chart/route.ts (which
  // shares this event union) does not, since prompt-to-chart has no
  // follow-up concept.
  | { type: "conversation"; messages: ModelMessage[] }
  | { type: "done" };

/** /api/ai/query — plans a SQL query, then runs it. */
export type AiQueryEvent = AiStreamEvent<AiQueryPlan>;

/** /api/ai/chart — plans a chart spec, then runs its query for the preview. */
export type AiChartEvent = AiStreamEvent<BlockSpec>;

/** /api/ai/dashboard — plans a whole dashboard (no execution; see generate-dashboard-modal.tsx). */
export type AiDashboardEvent = AiStreamEvent<AiDashboardPlan>;
