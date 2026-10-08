import { type AiAgentEvent, type AiPromptVariable, type BlockSpec, type PlanChartResult, type PlanQueryResult } from "@/lib/types";
import { aiQueryPlanSchema, type AiQueryPlan } from "@/lib/schemas/ai-plan";
import { runPlanningAgent } from "./agent";
import { sqlRules, CHART_RULES, QUERY_CHART_HINT_RULES, variableRules } from "./prompts";
import { chartPlanSchema, toBlockSpec } from "./chart-plan";
import { type ModelMessage } from "ai";
import { lines } from "@/lib/str";

export interface PlanQueryOptions {
  autoDetectRelations: boolean | undefined;
  expandScope: boolean | undefined;
  signal: AbortSignal;
  actor: string | undefined;
  initialMessages: ModelMessage[] | undefined;
  schemas: string[] | undefined;
  maxExplorationSteps: number;
  temperature: number | undefined;
}

export async function* planQuery(
  question: string,
  scope: string[],
  opts: PlanQueryOptions,
): AsyncGenerator<AiAgentEvent<AiQueryPlan>, PlanQueryResult> {
  const {
    autoDetectRelations = false,
    expandScope = false,
    signal,
    actor,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  } = opts;
  return yield* runPlanningAgent({
    question,
    scope,
    autoDetectRelations,
    expandScope,
    buildExtraRules(forced) {
      return lines(
        sqlRules(forced, autoDetectRelations),
        "- chartTypeHints: visualizations if obvious from the question, else []; xField/yFields/seriesField describe chartTypeHints[0].",
        QUERY_CHART_HINT_RULES,
      );
    },
    finalTool: { name: "submit_plan", description: "Submit the finished query plan.", schema: aiQueryPlanSchema },
    signal,
    actor,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  });
}

export interface PlanChartOptions {
  variables: AiPromptVariable[] | undefined;
  autoDetectRelations: boolean | undefined;
  expandScope: boolean | undefined;
  signal: AbortSignal;
  actor: string | undefined;
  initialMessages: ModelMessage[] | undefined;
  schemas: string[] | undefined;
  maxExplorationSteps: number;
  temperature: number | undefined;
}

export async function* planChart(
  prompt: string,
  scope: string[],
  {
    variables,
    autoDetectRelations = false,
    expandScope = false,
    signal,
    actor,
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
      lines.dual(
        sqlRules(forced, autoDetectRelations, false),
        lines("Planning a CHART. Additional rules:", CHART_RULES),
        variableRules(variables),
      ),
    finalTool: { name: "submit_chart_plan", description: "Submit the finished chart plan.", schema: chartPlanSchema },
    signal,
    actor,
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
