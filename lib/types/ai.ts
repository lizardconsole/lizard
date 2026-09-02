import type { ModelMessage } from "ai";
import type { QueryResult, QueryTarget, SqlDialect } from "./query";
import type { DatetimeRange } from "@/lib/date-presets";
import {
  CHART_TYPES,
  type AiHintableChartType,
  type BlockSpec,
  type ChartType,
  type DashboardVariable,
} from "./dashboard";
import type { PanelPosition } from "@/lib/dashboard-layout";

export const CHART_TYPE_HINTS = [
  ...(Object.keys(CHART_TYPES) as ChartType[]).filter((t): t is AiHintableChartType => CHART_TYPES[t].aiHint),
  "table",
] as const;
export type ChartTypeHint = (typeof CHART_TYPE_HINTS)[number];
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

export interface AiDashboardPanelPlan extends PanelPosition {
  spec: BlockSpec;
  validationWarning?: string;
}

export interface AiDashboardPlan {
  name: string;
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  wantsDateRange: boolean;
  datetimeDefault: DatetimeRange | null;
  planWarnings?: string[];
  variableWarnings?: { name: string; error: string }[];
}

export interface PlanDashboardResult {
  plan: AiDashboardPlan;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

export type AiAgentEvent<TPlan> =
  | { type: "phase"; phase: "exploring" | "planning" | "validating" }
  | { type: "tool_call"; id: string; name: string; label: string }
  | { type: "tool_result"; id: string; name: string; summary: string }
  | { type: "plan"; plan: TPlan }
  | { type: "error"; message: string };

export type AiStreamEvent<TPlan> =
  | AiAgentEvent<TPlan>
  | { type: "phase"; phase: "executing" }
  | { type: "result"; result: QueryResult }
  | { type: "conversation"; messages: ModelMessage[] }
  | { type: "done" };

/** /api/ai/query — plans a SQL query, then runs it. */
export type AiQueryEvent = AiStreamEvent<AiQueryPlan>;

/** /api/ai/chart — plans a chart spec, then runs its query for the preview. */
export type AiChartEvent = AiStreamEvent<BlockSpec>;

/** /api/ai/dashboard — plans a whole dashboard (no execution; see generate-dashboard-modal.tsx). */
export type AiDashboardEvent = AiStreamEvent<AiDashboardPlan>;
