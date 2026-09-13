import { z } from "zod";
import {
  CHART_TYPE_HINTS,
  type AiAgentEvent,
  type AiPromptVariable,
  type AiQueryPlan,
  type BlockSpec,
  type ChartTypeHint,
  type PlanChartResult,
  type PlanQueryResult,
} from "@/lib/types";
import { runPlanningAgent } from "./agent";
import { sqlRules, CHART_RULES, QUERY_CHART_HINT_RULES } from "./prompts/query";
import { chartPlanSchema, toBlockSpec } from "./chart-plan";
import { nullable } from "./nullable";
import { type ModelMessage } from "ai";

const planSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  explanation: z.string(),
  chartTypeHints: z
    .array(z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]))
    .catch([]),
  xField: nullable(z.string()),
  yFields: z.array(z.string()).catch([]),
  seriesField: nullable(z.string()),
});

export interface PlanQueryOptions {
  autoDetectRelations?: boolean;
  expandScope?: boolean;
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  schemas?: string[];
  maxExplorationSteps: number;
  temperature?: number;
}

export async function* planQuery(
  question: string,
  scope: string[],
  {
    autoDetectRelations = false,
    expandScope = false,
    signal,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  }: PlanQueryOptions,
): AsyncGenerator<AiAgentEvent<AiQueryPlan>, PlanQueryResult> {
  return yield* runPlanningAgent({
    question,
    scope,
    autoDetectRelations,
    expandScope,
    buildExtraRules(forced) {
      return `${sqlRules(forced, autoDetectRelations)}\n- chartTypeHints: visualizations if obvious from the question, else []; xField/yFields/seriesField describe chartTypeHints[0].\n${QUERY_CHART_HINT_RULES}`;
    },
    finalTool: { name: "submit_plan", description: "Submit the finished query plan.", schema: planSchema },
    signal,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  });
}

function formatVariableRules(variables?: AiPromptVariable[]): string {
  if (!variables || variables.length === 0) return "";
  const varList = variables
    .map((v) => {
      if (v.type === "daterange") {
        return `- Date range variable "${v.label}": use token \${${v.name}.from} for start (${v.from}) and \${${v.name}.to} for end (${v.to})`;
      }
      return `- Variable "${v.label}": use token \${${v.name}} (type: ${v.type}${v.value ? `, current value: "${v.value}"` : ""})`;
    })
    .join("\n");

  return `\n\nAVAILABLE DASHBOARD VARIABLES (use Grafana-style \${var_name} token syntax in SQL WHERE clauses when appropriate):\n${varList}\n- Leverage these \${var_name} (or \${var_name.from} / \${var_name.to} for date ranges) tokens in SQL filtering instead of hardcoding static values whenever the prompt requests filtering by these parameters.`;
}

export interface PlanChartOptions {
  variables?: AiPromptVariable[];
  autoDetectRelations?: boolean;
  expandScope?: boolean;
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  schemas?: string[];
  maxExplorationSteps: number;
  temperature?: number;
}

export async function* planChart(
  prompt: string,
  scope: string[],
  {
    variables,
    autoDetectRelations = false,
    expandScope = false,
    signal,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  }: PlanChartOptions,
): AsyncGenerator<AiAgentEvent<BlockSpec>, PlanChartResult> {
  const gen = runPlanningAgent({
    question: prompt,
    scope,
    autoDetectRelations,
    expandScope,
    buildExtraRules: (forced) =>
      `${sqlRules(forced, autoDetectRelations, false)}\n\nPlanning a CHART. Additional rules:\n${CHART_RULES}${formatVariableRules(variables)}`,
    finalTool: { name: "submit_chart_plan", description: "Submit the finished chart plan.", schema: chartPlanSchema },
    signal,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  });

  let step = await gen.next();
  while (!step.done) {
    const event = step.value;
    yield event.type === "plan" ? { type: "plan", plan: toBlockSpec(event.plan) } : event;
    step = await gen.next();
  }
  const { plan, responseMessages, finalToolCallId } = step.value;
  return {
    spec: toBlockSpec(plan),
    responseMessages,
    finalToolCallId,
  };
}
