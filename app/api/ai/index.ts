import {
  type AiAgentEvent,
  type AiPromptVariable,
  type PanelDraft,
  type PlanChartResult,
  type PlanQueryResult,
  type ViewHint,
} from "@/lib/types";
import type { Actor } from "@/lib/auth/actor";
import { aiQueryPlanSchema, type AiQueryPlan } from "@/lib/schemas/ai-plan";
import { runPlanningAgent } from "./agent";
import { sqlRules, CHART_RULES, QUERY_CHART_HINT_RULES, variableRules } from "./prompts";
import { chartPlanSchema, toPanelDraft } from "./chart-plan";
import { type ModelMessage } from "ai";
import { lines } from "@/lib/str";
import { connectionIds, connectionNames } from "@/lib/metadata/dashboard";

export interface PlanQueryOptions {
  autoDetectRelations: boolean | undefined;
  signal: AbortSignal;
  actor: Actor | undefined;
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
  const { autoDetectRelations = false, signal, actor, initialMessages, schemas, maxExplorationSteps, temperature } = opts;
  const gen = runPlanningAgent({
    question,
    scope: await connectionNames(scope),
    autoDetectRelations,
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
    keepResult: true,
  });

  let step = await gen.next();
  while (!step.done) {
    const event = step.value;
    yield event.type === "plan"
      ? { type: "plan", plan: { ...event.plan, connections: await connectionIds(event.plan.connections) } }
      : event;
    step = await gen.next();
  }
  return step.value;
}

export interface PlanChartOptions {
  variables: AiPromptVariable[] | undefined;
  autoDetectRelations: boolean | undefined;
  signal: AbortSignal;
  actor: Actor | undefined;
  initialMessages: ModelMessage[] | undefined;
  schemas: string[] | undefined;
  maxExplorationSteps: number;
  temperature: number | undefined;
  viewType: ViewHint | undefined;
}

export async function* planChart(
  prompt: string,
  scope: string[],
  {
    variables,
    autoDetectRelations = false,
    signal,
    actor,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
    viewType,
  }: PlanChartOptions,
): AsyncGenerator<AiAgentEvent<PanelDraft>, PlanChartResult> {
  const gen = runPlanningAgent({
    question: viewType ? `${prompt}\n\nviewType: ${viewType}` : prompt,
    scope: await connectionNames(scope),
    autoDetectRelations,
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
    yield event.type === "plan" ? { type: "plan", plan: await toPanelDraft(event.plan) } : event;
    step = await gen.next();
  }
  const { plan, responseMessages, finalToolCallId } = step.value;
  return {
    panel: await toPanelDraft(plan),
    responseMessages,
    finalToolCallId,
  };
}
