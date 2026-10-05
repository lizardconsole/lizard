import type { ModelMessage } from "ai";
import type { QueryResult } from "./query";
import type { DatetimeRange } from "@/lib/date-presets";
import { CHART_TYPES, type AiHintableChartType, type BlockSpec, type ChartType, type DashboardVariable } from "./dashboard";
import type { PanelPosition } from "@/lib/dashboard-layout";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";

export const CHART_TYPE_HINTS = [
  ...(Object.keys(CHART_TYPES) as ChartType[]).filter((t): t is AiHintableChartType => CHART_TYPES[t].aiHint),
  "table",
] as const;
export type ChartTypeHint = (typeof CHART_TYPE_HINTS)[number];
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
  validationWarning: string | undefined;
}

export interface AiDashboardPlan {
  name: string;
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  wantsDateRange: boolean;
  datetimeDefault: DatetimeRange | null;
  planWarnings: string[];
  variableWarnings: VariableWarning[];
}

export interface PlanDashboardResult {
  plan: AiDashboardPlan;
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
  | AiAgentEvent<TPlan>
  | { type: "phase"; phase: "executing" }
  | { type: "result"; result: QueryResult }
  | { type: "conversation"; messages: ModelMessage[] }
  | { type: "done" };

export type AiQueryEvent = AiStreamEvent<AiQueryPlan>;

export type AiChartEvent = AiStreamEvent<BlockSpec>;

export type AiDashboardEvent = AiStreamEvent<AiDashboardPlan>;

export interface DoctorTableFinding {
  schema: string;
  table: string;
  label: string;
  tags: string[];
  note: string;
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
  fromSchema: string;
  fromTable: string;
  toSchema: string;
  toTable: string;
  pairs: RelationshipPair[];
  label: string | null;
  joinHint: string | null;
  note: string;
  sample: RelationshipSample | null;
}

export type DoctorPhase = "labels" | "relationships";
export type DoctorBatchKind = DoctorPhase;

export const DOCTOR_PHASES: DoctorPhase[] = ["labels", "relationships"];

export interface DoctorScope {
  schemas: string[];
  tables: number;
  labelTargets: number;
  labelBatches: number;
  relationshipBatches: number;
  phases: DoctorPhase[];
}

export interface DoctorProgress {
  labels: string | null;
  relationships: string | null;
}

export type AiDoctorEvent =
  | { type: "scope"; scope: DoctorScope }
  | { type: "batch_start"; id: string; kind: DoctorPhase; tables: string[] }
  | { type: "batch_error"; id: string; kind: DoctorPhase; message: string }
  | { type: "tables"; id: string; tables: DoctorTableFinding[] }
  | { type: "relationships"; id: string; relationships: DoctorRelationshipFinding[] }
  | { type: "rejected"; id: string; count: number; minMatchRatio: number }
  | { type: "connection_note"; note: string }
  | { type: "phase_done"; phase: DoctorPhase }
  | { type: "error"; message: string }
  | { type: "done" };
