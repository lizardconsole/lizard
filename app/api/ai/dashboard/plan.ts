import type { AiAgentEvent, AiDashboardPlan, PlanDashboardResult } from "@/lib/types";
import { type ModelMessage } from "ai";
import { runDashboardPlanningAgent } from "./planning-agent";
import { validateAndFixDashboard } from "./validation-agent";

export interface PlanDashboardOptions {
  autoDetectRelations?: boolean;
  expandScope?: boolean;
  wantsDateRange: boolean;
  maxExplorationSteps?: number;
  temperature?: number;
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  schemas?: string[];
  actor: string;
}

export async function* planDashboard(
  prompt: string,
  scope: string[],
  {
    autoDetectRelations = false,
    expandScope = false,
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
    expandScope,
    wantsDateRange: forcedDateRange,
    maxExplorationSteps,
    temperature,
    signal,
    initialMessages,
    schemas,
  });

  const referencedScope = Array.from(
    new Set([
      ...scope,
      ...rawPanels.flatMap((p) => p.spec.query.connections),
      ...rawVariables.flatMap((v) =>
        v.type === "autocomplete"
          ? v.connections
          : v.type === "select" && v.source.kind === "query"
            ? v.source.connections
            : [],
      ),
    ]),
  );

  const { panels, variables, variableWarnings } = yield* validateAndFixDashboard(rawPanels, rawVariables, {
    scope: referencedScope,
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
    planWarnings: planWarnings.length ? planWarnings : undefined,
    variableWarnings: variableWarnings.length ? variableWarnings : undefined,
  };
  yield { type: "plan", plan };
  return { plan, responseMessages, finalToolCallId };
}
