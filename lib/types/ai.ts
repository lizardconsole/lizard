import type { ModelMessage } from "ai";
import type { QueryResult } from "./query";
import type { DatetimeRange } from "@/lib/date";
import { CHART_TYPES, type AiHintableChartType, type ChartType, type DashboardVariable, type PanelDraft } from "./dashboard";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";

export const CHART_TYPE_HINTS = [
  ...(Object.keys(CHART_TYPES) as ChartType[]).filter((t): t is AiHintableChartType => CHART_TYPES[t].aiHint),
  "table",
] as const;
export type ChartTypeHint = (typeof CHART_TYPE_HINTS)[number];

export const VIEW_HINTS = [
  ...(Object.keys(CHART_TYPES) as ChartType[]),
  "table",
  "kanban",
  "gallery",
  "record",
  "document",
  "pivot",
  "flow",
  "html",
] as const;
export type ViewHint = (typeof VIEW_HINTS)[number];
export interface VariableWarning {
  name: string;
  error: string;
}

export interface AiPromptVariable {
  name: string;
  label: string;
  type: string;
  value?: string;
  from?: string;
  to?: string;
}

export interface PlanExecution {
  result?: QueryResult;
  failure?: unknown;
}

export interface PlanQueryResult {
  plan: AiQueryPlan;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
  execution: PlanExecution | undefined;
}

export interface PlanChartResult {
  panel: PanelDraft;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

export type AiAgentEvent<TPlan> =
  | { type: "phase"; phase: "exploring" | "planning" | "validating" }
  | { type: "tool_call"; id: string; name: string; label: string; input?: unknown }
  | { type: "tool_result"; id: string; name: string; summary: string; output?: unknown; dbml?: string | undefined }
  | { type: "dbml"; dbml: string }
  | { type: "plan"; plan: TPlan }
  | { type: "error"; message: string };

export type AiStreamEvent<TPlan> =
  AiAgentEvent<TPlan> | { type: "phase"; phase: "executing" } | { type: "result"; result: QueryResult } | { type: "done" };

export type AiQueryEvent = AiStreamEvent<AiQueryPlan>;

export type AiChartEvent = AiStreamEvent<PanelDraft>;

export interface DashboardPanelBrief {
  id: string;
  title: string;
  chartType: ChartTypeHint;
  intent: string;
  tables: string[];
  w: number;
  h: number;
}

export interface DashboardOutline {
  name: string;
  wantsDateRange: boolean;
  datetimeDefault: DatetimeRange | null;
  variables: DashboardVariable[];
  panels: DashboardPanelBrief[];
  warnings: string[];
}

export interface GeneratedPanel extends PanelDraft {
  warning: string | undefined;
}

export type AiDashboardOutlineEvent = AiAgentEvent<never> | { type: "outline"; outline: DashboardOutline };

export type AiDashboardPanelEvent = AiAgentEvent<never> | { type: "panel"; panel: GeneratedPanel };

export interface DoctorTableFinding {
  schema: string | null;
  table: string;
  label: string;
  tags: string[];
  note: string;
}

export interface DoctorColumnDescription {
  column: string;
  help: string;
}

export interface DoctorDescriptionFinding {
  schema: string | null;
  table: string;
  note: string;
  columns: DoctorColumnDescription[];
}

export interface RelationshipPair {
  from: string;
  to: string;
}

export interface RelationshipSample {
  sampled: number;
  matched: number;
}

export interface DoctorRelationshipFinding {
  fromSchema: string | null;
  fromTable: string;
  toSchema: string | null;
  toTable: string;
  pairs: RelationshipPair[];
  label: string | null;
  joinHint: string | null;
  note: string;
  sample: RelationshipSample | null;
}

export type DoctorPhase = "labels" | "descriptions" | "relationships";
export type DoctorBatchKind = DoctorPhase;

export const DOCTOR_PHASES: DoctorPhase[] = ["labels", "descriptions", "relationships"];

export interface DoctorScope {
  schemas: string[];
  tables: number;
  labelTargets: number;
  descriptionTargets: number;
  batches: Record<DoctorPhase, number>;
  phases: DoctorPhase[];
}

export type AiDoctorEvent =
  | { type: "scope"; scope: DoctorScope }
  | { type: "batch_start"; id: string; kind: DoctorPhase; tables: string[] }
  | { type: "batch_error"; id: string; kind: DoctorPhase; message: string }
  | { type: "warning"; id: string; kind: DoctorPhase; message: string }
  | { type: "batch_reused"; id: string; kind: DoctorPhase }
  | { type: "batch_done"; id: string; kind: DoctorPhase }
  | { type: "tables"; id: string; tables: DoctorTableFinding[] }
  | { type: "descriptions"; id: string; descriptions: DoctorDescriptionFinding[] }
  | { type: "relationships"; id: string; relationships: DoctorRelationshipFinding[] }
  | { type: "rejected"; id: string; count: number; minMatchRatio: number }
  | { type: "connection_note"; note: string }
  | { type: "phase_done"; phase: DoctorPhase }
  | { type: "error"; message: string }
  | { type: "done" };
