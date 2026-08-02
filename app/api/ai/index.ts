// AI text-to-SQL / text-to-chart planning. The model only ever produces a
// structured plan (validated with zod); execution always goes through the SQL
// Guard + read-only roles. The guard, not the prompt, is the security boundary.
//
// Schema exploration is on-demand rather than a full catalog dump — see
// ./agent.ts for the tool-calling loop and ./tools/ for each tool's catalog
// slicing.
import { z } from "zod";
import {
  CHART_TYPE_HINTS,
  type AiAgentEvent,
  type AiQueryPlan,
  type ChartSpec,
  type DashboardVariable,
} from "@/lib/types";
import { runPlanningAgent } from "./agent";
import { sqlRules, CHART_RULES } from "./prompts/query";

// ---------- plans & validation ----------

const planSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  explanation: z.string(),
  chartTypeHint: z.enum(CHART_TYPE_HINTS).nullable(),
});

const chartSpecSchema = z.object({
  title: z.string(),
  chartType: z.enum(["line", "bar", "pie", "stat", "table", "area"]),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  xField: z.string().nullable(),
  yFields: z.array(z.string()),
  seriesField: z.string().nullable(),
});

// An async generator: yields progress (AiAgentEvent) as the model explores
// the catalog, then returns the finished plan once it calls submit_plan.
// `for await`/`yield*` (see /api/ai/query's route) gets both live.
export async function* planQuery(
  question: string,
  // The connections to plan against — required and non-empty; see getCatalog.
  scope: string[],
  // Opt-in relaxation of the join rule for same-connection tables with no
  // declared relation — see prompts/query.ts's joinRule doc comment. Never
  // extends to federated (cross-connection) joins regardless of this flag.
  autoDetectRelations = false,
  signal?: AbortSignal,
): AsyncGenerator<AiAgentEvent<AiQueryPlan>, AiQueryPlan> {
  return yield* runPlanningAgent({
    question,
    scope,
    buildExtraRules: (forced) =>
      `${sqlRules(forced, autoDetectRelations)}\n- chartTypeHint: best-guess visualization (${CHART_TYPE_HINTS.join("/")}) if obvious from the question, else null.`,
    finalTool: { name: "submit_plan", description: "Submit the finished query plan.", schema: planSchema },
    signal,
  });
}

function formatVariableRules(variables?: DashboardVariable[]): string {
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

// A generator, like planQuery: the planning agent emits the same exploration
// progress either way, and draining it meant the chart flow sat behind a bare
// spinner while the model worked. Both AI entry points now stream the same
// events to the same client renderer.
export async function* planChart(
  prompt: string,
  // The connections to plan against — required and non-empty; see getCatalog.
  scope: string[],
  variables?: DashboardVariable[],
  autoDetectRelations = false,
  signal?: AbortSignal,
): AsyncGenerator<AiAgentEvent<ChartSpec>, ChartSpec> {
  const gen = runPlanningAgent({
    question: prompt,
    scope,
    buildExtraRules: (forced) =>
      `${sqlRules(forced, autoDetectRelations)}\n\nPlanning a CHART. Additional rules:\n${CHART_RULES}${formatVariableRules(variables)}`,
    finalTool: { name: "submit_chart_plan", description: "Submit the finished chart plan.", schema: chartSpecSchema },
    signal,
  });
  // Stepped by hand rather than `yield*` so the plan event carries a complete
  // ChartSpec: the model's schema omits the three user-configured fields, and a
  // client shouldn't have to know that the streamed spec and the returned one
  // are different shapes.
  let step = await gen.next();
  while (!step.done) {
    const event = step.value;
    yield event.type === "plan" ? { type: "plan", plan: withSpecDefaults(event.plan) } : event;
    step = await gen.next();
  }
  return withSpecDefaults(step.value);
}

// linkTo/thresholds/cacheSeconds are user-configured in SpecControls after the
// fact, not something worth asking the model to guess at — default null.
function withSpecDefaults(spec: Omit<ChartSpec, "linkTo" | "thresholds" | "cacheSeconds">): ChartSpec {
  return { ...spec, linkTo: null, thresholds: null, cacheSeconds: null };
}
