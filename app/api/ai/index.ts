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
  type AiPromptVariable,
  type AiQueryPlan,
  type BlockSpec,
  type BlockView,
  type ChartTypeHint,
  type DashboardVariable,
  type SelectSource,
  type PlanChartResult,
  type PlanQueryResult,
  type AiDashboardPanelPlan,
  type AiDashboardPlan,
  type PlanDashboardResult,
} from "@/lib/types";
import { querySourceFieldsSchema } from "@/lib/schemas/dashboard";
import { packPanels } from "@/lib/dashboard-layout";
import { runPlanningAgent, runDashboardPlanningAgent } from "./agent";
import { sqlRules, CHART_RULES, QUERY_CHART_HINT_RULES, DASHBOARD_RULES } from "./prompts/query";
import { type ModelMessage } from "ai";

// ---------- plans & validation ----------

const planSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  explanation: z.string(),
  chartTypeHints: z
    .array(z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]))
    .catch([]),
  xField: z.string().nullable().catch(null),
  yFields: z.array(z.string()).catch([]),
  seriesField: z.string().nullable().catch(null),
});

// The *model's* output shape, deliberately flat and deliberately not
// BlockSpec. Two reasons: the planning agent constrains its plan type to
// carry target/connections/sql/dialect at the top level (it rewrites them
// when the UI has already pinned a connection), and a nested discriminated
// union is a poor thing to ask a model to emit reliably. toBlockSpec below
// converts it once, at the boundary.
const chartPlanSchema = z.object({
  title: z.string(),
  chartType: z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  xField: z.string().nullable(),
  yFields: z.array(z.string()),
  seriesField: z.string().nullable(),
});

type ChartPlan = z.infer<typeof chartPlanSchema>;

export interface PlanQueryOptions {
  // Opt-in relaxation of the join rule for same-connection tables with no
  // declared relation — see prompts/query.ts's joinRule doc comment. Never
  // extends to federated (cross-connection) joins regardless of this flag.
  autoDetectRelations?: boolean;
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  // Narrows `scope` to just these schema names — see filterCatalogSchemas
  // (./catalog-text.ts). Only meaningful (and only ever sent by the UI) for
  // a single postgres connection.
  schemas?: string[];
}

// An async generator: yields progress (AiAgentEvent) as the model explores
// the catalog, then returns the finished plan once it calls submit_plan.
// `for await`/`yield*` (see /api/ai/query's route) gets both live.
//
// Every optional param after `signal` (a required one) lives together in one
// trailing options object instead of staying positional — a required
// parameter can't follow an optional one in a plain positional list.
export async function* planQuery(
  question: string,
  // The connections to plan against — required and non-empty; see getCatalog.
  scope: string[],
  { autoDetectRelations = false, signal, initialMessages, schemas }: PlanQueryOptions,
): AsyncGenerator<AiAgentEvent<AiQueryPlan>, PlanQueryResult> {
  return yield* runPlanningAgent({
    question,
    scope,
    autoDetectRelations,
    buildExtraRules: (forced) =>
      `${sqlRules(forced, autoDetectRelations)}\n- chartTypeHints: visualizations if obvious from the question, else []; xField/yFields/seriesField describe chartTypeHints[0].\n${QUERY_CHART_HINT_RULES}`,
    finalTool: { name: "submit_plan", description: "Submit the finished query plan.", schema: planSchema },
    signal,
    initialMessages,
    schemas,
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
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  // Narrows `scope` to just these schema names — see filterCatalogSchemas
  // (./catalog-text.ts). Only meaningful (and only ever sent by the UI) for
  // a single postgres connection.
  schemas?: string[];
}

// A generator, like planQuery: the planning agent emits the same exploration
// progress either way, and draining it meant the chart flow sat behind a bare
// spinner while the model worked. Both AI entry points now stream the same
// events to the same client renderer.
//
// Same reasoning as PlanQueryOptions: everything after the required `signal`
// lives in one trailing options object rather than as bare positional params.
export async function* planChart(
  prompt: string,
  // The connections to plan against — required and non-empty; see getCatalog.
  scope: string[],
  { variables, autoDetectRelations = false, signal, initialMessages, schemas }: PlanChartOptions,
): AsyncGenerator<AiAgentEvent<BlockSpec>, PlanChartResult> {
  const gen = runPlanningAgent({
    question: prompt,
    scope,
    autoDetectRelations,
    buildExtraRules: (forced) =>
      `${sqlRules(forced, autoDetectRelations, false)}\n\nPlanning a CHART. Additional rules:\n${CHART_RULES}${formatVariableRules(variables)}`,
    finalTool: { name: "submit_chart_plan", description: "Submit the finished chart plan.", schema: chartPlanSchema },
    signal,
    initialMessages,
    schemas,
  });
  // Stepped by hand rather than `yield*` so the plan event carries a finished
  // BlockSpec: the model emits the flat plan shape above, and a client
  // shouldn't have to know the streamed spec and the returned one differ.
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

/**
 * The model's flat plan → a BlockSpec.
 *
 * linkTo/thresholds/cacheSeconds are user-configured in SpecControls after
 * the fact, not worth asking the model to guess at, so they default to null.
 * A "table" answer becomes a table view rather than a chart type — the model
 * is allowed to say "just show the rows", and that's no longer a ChartType.
 */
function toBlockSpec(plan: ChartPlan): BlockSpec {
  const view: BlockView =
    plan.chartType === "table"
      ? { kind: "table", columns: null }
      : {
          kind: "chart",
          chartType: plan.chartType,
          xField: plan.xField,
          yFields: plan.yFields,
          seriesField: plan.seriesField,
          thresholds: null,
        };
  return {
    title: plan.title,
    query: {
      target: plan.target,
      connections: plan.connections,
      sql: plan.sql,
      dialect: plan.dialect,
    },
    view,
    linkTo: null,
    cacheSeconds: null,
  };
}

// ---------- whole-dashboard plan ----------

// Same identifier shape lib/schemas/dashboard.ts's dashboardVariableSchema
// requires (it's the ${name} substitution token — see substituteVariables).
const variableName = z.string().regex(/^\w+$/, "Name must be letters, numbers, or underscore");

const dashboardPanelPlanSchema = chartPlanSchema.extend({
  // Grid size hint only — position is packed server-side (see
  // lib/dashboard-layout.ts's packPanels). w: 2-12 (12-col grid; 1 is a
  // near-unusable sliver), h: rows of 40px, floor 3 (grid-view.tsx's own
  // minH).
  w: z.number().int().min(2).max(12),
  h: z.number().int().min(3).max(16),
});

// "select" only: either source (query-backed, reflects real data) or
// staticOptions (a hand-typed fixed vocabulary) is populated, never both —
// see DASHBOARD_RULES, enforced below (not just documented) since
// toDashboardVariable silently falls back to an empty static list otherwise.
// querySourceFieldsSchema is the same field set lib/schemas/dashboard.ts's
// dashboardVariableSchema already uses for a select's query source and an
// autocomplete variable's own SQL. multi controls substituteVariables'
// quoting mode (lib/dashboard-variables.ts) — see DASHBOARD_RULES and
// tools/validate-panel.ts, which exercises it.
const dashboardVariablePlanSchema = z
  .object({
    name: variableName,
    label: z.string(),
    type: z.enum(["text", "select", "autocomplete"]),
    value: z.string(),
    multi: z.boolean().optional(),
    source: z.object(querySourceFieldsSchema).nullable(),
    staticOptions: z.array(z.object({ label: z.string(), value: z.string() })).nullable(),
  })
  .refine(
    (v) => {
      if (v.type === "select") return (v.source !== null) !== (v.staticOptions !== null);
      if (v.type === "autocomplete") return v.source !== null;
      return true;
    },
    { message: "select needs exactly one of source/staticOptions; autocomplete requires source.", path: ["source"] },
  );

const dashboardPlanSchema = z.object({
  name: z.string(),
  panels: z.array(dashboardPanelPlanSchema).min(1),
  variables: z.array(dashboardVariablePlanSchema),
  // A real DashboardVariable of type "daterange" doesn't exist — it's the
  // dashboard-wide showDatetime toggle instead (DashboardOptions). This just
  // tells the caller to turn that on, not to create a variable.
  wantsDateRange: z.boolean(),
});

type DashboardPlan = z.infer<typeof dashboardPlanSchema>;

function toDashboardVariable(v: DashboardPlan["variables"][number]): DashboardVariable {
  if (v.type === "text") return { name: v.name, label: v.label, type: "text", value: v.value };
  if (v.type === "autocomplete") {
    if (!v.source) throw new Error(`AI proposed autocomplete variable "${v.name}" with no source query.`);
    return { name: v.name, label: v.label, type: "autocomplete", ...v.source, value: v.value };
  }
  const source: SelectSource = v.source
    ? { kind: "query", ...v.source }
    : { kind: "static", options: v.staticOptions ?? [] };
  return {
    name: v.name,
    label: v.label,
    type: "select",
    source,
    value: v.value,
    multi: v.multi,
    values: v.multi ? [v.value] : undefined,
  };
}

function toDashboardPanels(panels: DashboardPlan["panels"]): AiDashboardPanelPlan[] {
  const positions = packPanels(panels.map((p) => ({ w: p.w, h: p.h })));
  return panels.map((p, i) => ({ spec: toBlockSpec(p), ...positions[i] }));
}

export interface PlanDashboardOptions {
  autoDetectRelations?: boolean;
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  schemas?: string[];
  // validate_panel's audit trail (see runDashboardPlanningAgent) — required,
  // unlike planQuery/planChart, which only audit-log once execution happens
  // at the route layer.
  actor: string;
}

// Unlike planChart, there's no incremental preview to convert mid-stream (a
// dashboard's summary only renders once the whole plan is settled — see
// generate-dashboard-modal.tsx): the underlying agent's own raw "plan" event
// is dropped, and one converted+packed "plan" event is yielded right before
// returning instead.
export async function* planDashboard(
  prompt: string,
  scope: string[],
  { autoDetectRelations = false, signal, initialMessages, schemas, actor }: PlanDashboardOptions,
): AsyncGenerator<AiAgentEvent<AiDashboardPlan>, PlanDashboardResult> {
  const gen = runDashboardPlanningAgent<DashboardPlan>({
    question: prompt,
    scope,
    autoDetectRelations,
    buildExtraRules: (forced) =>
      `${sqlRules(forced, autoDetectRelations, false)}\n\nPlanning a WHOLE DASHBOARD. Additional rules:\n${DASHBOARD_RULES}`,
    finalTool: {
      name: "submit_dashboard_plan",
      description: "Submit the finished dashboard plan.",
      schema: dashboardPlanSchema,
    },
    signal,
    initialMessages,
    schemas,
    actor,
    // Scoped to one connection, the model sometimes still answers e.g.
    // dialect:"mongo" for what has to be dialect:"duckdb" (the federation
    // engine) — same quirk runPlanningAgent corrects for a single query;
    // here it has to be applied to every panel in the array.
    rewriteRawInput: (raw, forced) => {
      if (!forced || !Array.isArray(raw.panels)) return;
      for (const p of raw.panels) {
        if (!p || typeof p !== "object") continue;
        const panel = p as Record<string, unknown>;
        panel.target = forced.target;
        panel.dialect = forced.dialect;
        panel.connections = [forced.name];
      }
    },
  });
  let step = await gen.next();
  while (!step.done) {
    if (step.value.type !== "plan") yield step.value;
    step = await gen.next();
  }
  const { plan: rawPlan, responseMessages, finalToolCallId } = step.value;
  const plan: AiDashboardPlan = {
    name: rawPlan.name,
    panels: toDashboardPanels(rawPlan.panels),
    variables: rawPlan.variables.map(toDashboardVariable),
    wantsDateRange: rawPlan.wantsDateRange,
  };
  yield { type: "plan", plan };
  return { plan, responseMessages, finalToolCallId };
}
