import type { AiDashboardPanelEvent, DashboardPanelBrief, DashboardVariable, GeneratedPanel } from "@/lib/types";
import type { Actor } from "@/lib/auth/actor";
import { lines } from "@/lib/str";
import { logAiError } from "@/lib/logger";
import { substituteVariables, withAiValidationProbes } from "@/lib/dashboard-variables";
import { runPlanningAgent } from "../../agent";
import { isMongoPlan, sqlRules } from "../../prompts";
import { chartPlanSchema, toBlockSpec, type ChartPlan } from "../../chart-plan";
import { panelQuestion, panelRules } from "../prompts";
import { heuristicCheck, panelRequiredColumns, resolveRealisticVariables, runFixAgent, type QueryItemQuery } from "../validation-agent";
import { warningFor } from "../verification";

const PANEL_TOOL_NAME = "submit_panel";
const PANEL_FIX_ID = "panel";

export interface PanelOptions {
  prompt: string;
  brief: DashboardPanelBrief;
  scope: string[];
  schemas: string[] | undefined;
  variables: DashboardVariable[];
  wantsDateRange: boolean;
  autoDetectRelations: boolean;
  maxExplorationSteps: number;
  temperature: number | undefined;
  actor: Actor;
  signal: AbortSignal;
}

export async function* generateDashboardPanel(opts: PanelOptions): AsyncGenerator<AiDashboardPanelEvent, GeneratedPanel> {
  const { prompt, brief, scope, schemas, variables, wantsDateRange, autoDetectRelations, actor, signal } = opts;
  const testVariables = await resolveRealisticVariables(variables, actor, signal);
  const probes = withAiValidationProbes(testVariables);

  const planning = runPlanningAgent<ChartPlan>({
    question: panelQuestion(prompt, brief),
    scope,
    autoDetectRelations,
    buildExtraRules: (forced) =>
      lines.dual(sqlRules(forced, autoDetectRelations, false), panelRules({ mongo: isMongoPlan(forced), wantsDateRange, variables })),
    finalTool: { name: PANEL_TOOL_NAME, description: "Submit the chart plan for this one panel.", schema: chartPlanSchema },
    signal,
    actor,
    initialMessages: undefined,
    schemas,
    maxExplorationSteps: opts.maxExplorationSteps,
    temperature: opts.temperature,
    prepareSQL: (sql, dialect) => substituteVariables(sql, probes, dialect),
  });
  let step = await planning.next();
  while (!step.done) {
    if (step.value.type !== "plan") yield step.value;
    step = await planning.next();
  }

  const { plan } = step.value;
  const spec = toBlockSpec(plan);
  const requiredColumns = panelRequiredColumns(spec);
  let query: QueryItemQuery = { ...spec.query, connections: plan.connections };
  let verification = await heuristicCheck(query, testVariables, actor, signal, requiredColumns);
  if (verification.status === "broken") {
    yield { type: "phase", phase: "validating" };
    try {
      const fixes = yield* runFixAgent([{ id: PANEL_FIX_ID, title: plan.title, query, requiredColumns, error: verification.error }], {
        scope,
        schemas,
        temperature: undefined,
        maxSteps: undefined,
        autoDetectRelations,
        hasVariables: variables.length > 0,
        signal,
      });
      const fix = fixes.get(PANEL_FIX_ID);
      if (fix) {
        query = fix;
        verification = await heuristicCheck(query, testVariables, actor, signal, requiredColumns);
      }
    } catch (e) {
      if (signal.aborted) throw e;
      logAiError(e);
    }
  }

  const { connections, ...fixedQuery } = query;
  return {
    title: plan.title,
    connections,
    spec: { ...spec, query: fixedQuery },
    warning: verification.status === "ok" ? undefined : warningFor(verification),
  };
}
