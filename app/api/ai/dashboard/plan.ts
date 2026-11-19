import type { AiAgentEvent, AiDashboardPlan, PlanDashboardResult } from "@/lib/types";
import { type ModelMessage } from "ai";
import { runDashboardPlanningAgent } from "./planning-agent";
import { validateAndFixDashboard } from "./validation-agent";

export interface PlanDashboardOptions {
  autoDetectRelations: boolean | undefined;
  wantsDateRange: boolean;
  maxExplorationSteps: number | undefined;
  temperature: number | undefined;
  signal: AbortSignal;
  initialMessages: ModelMessage[] | undefined;
  schemas: string[] | undefined;
  actor: string;
}

export async function* planDashboard(
  prompt: string,
  scope: string[],
  {
    autoDetectRelations = false,
    wantsDateRange: forcedDateRange,
    maxExplorationSteps,
    temperature,
    signal,
    initialMessages,
    schemas,
    actor,
  }: PlanDashboardOptions,
): AsyncGenerator<AiAgentEvent<AiDashboardPlan>, PlanDashboardResult> {
  const {
    name,
    panels: rawPanels,
    variables: rawVariables,
    wantsDateRange,
    datetimeDefault,
    planWarnings,
    responseMessages,
    finalToolCallId,
  } = yield* runDashboardPlanningAgent(prompt, scope, {
    autoDetectRelations,
    wantsDateRange: forcedDateRange,
    maxExplorationSteps,
    temperature,
    signal,
    initialMessages,
    schemas,
  });

  const { panels, variables, variableWarnings } = yield* validateAndFixDashboard(rawPanels, rawVariables, {
    scope,
    actor,
    signal,
    schemas,
  });

  const plan: AiDashboardPlan = {
    name,
    panels,
    variables,
    wantsDateRange,
    datetimeDefault,
    planWarnings,
    variableWarnings,
  };
  yield { type: "plan", plan };
  return { plan, responseMessages, finalToolCallId };
}
