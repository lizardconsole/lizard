import { generateText, tool, type Tool } from "ai";
import type { AiDashboardOutlineEvent, DashboardOutline, DashboardVariable, SelectSource } from "@/lib/types";
import type { Actor } from "@/lib/auth/actor";
import { LLM_DASHBOARD_OUTLINE_CHAR_BUDGET, LLM_DEFAULT_TEMPERATURE } from "@/config";
import { getCatalog } from "@/lib/introspect/catalog";
import { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { logAiError, logAiUsage } from "@/lib/logger";
import { errorMessage } from "@/lib/errors";
import { lines } from "@/lib/str";
import { v7 } from "@/lib/uuid";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { getAiModel } from "../../provider";
import { buildSkeleton, skeletonDetail } from "../../skeleton";
import { assertScopeIntrospectable, connectionNameResolver, filterCatalogSchemas } from "../../catalog-text";
import { isMongoPlan, sqlRules, systemMessages, todayQuestion } from "../../prompts";
import {
  canonicalizeAndValidateScope,
  countScopeTables,
  guidedToolInput,
  resolveForcedConnection,
  toolInputObject,
  type ForcedConnection,
} from "../../agent";
import { outlineRules } from "../prompts";
import { dashboardOutlineSchema, datedDashboardOutlineSchema, parseDashboardOutline, type DashboardVariablePlan } from "../plan-schema";
import {
  heuristicCheck,
  resolveRealisticVariables,
  runFixAgent,
  variableQuery,
  variableRequiredColumns,
  withVariableQuery,
  type QueryItemQuery,
} from "../validation-agent";
import { warningFor, type Verification } from "../verification";

const OUTLINE_TOOL_NAME = "submit_dashboard_outline";

export interface OutlineOptions {
  prompt: string;
  scope: string[];
  schemas: string[] | undefined;
  wantsDateRange: boolean;
  temperature: number | undefined;
  actor: Actor;
  signal: AbortSignal;
}

interface CheckedVariable {
  id: string;
  variable: DashboardVariable;
  query: QueryItemQuery;
  verification: Verification;
}

function toDashboardVariable(v: DashboardVariablePlan): DashboardVariable {
  if (v.type === "text") return { name: v.name, label: v.label, type: "text", value: v.value };
  if (v.type === "autocomplete") {
    if (!v.source) throw new Error(`AI proposed autocomplete variable "${v.name}" with no source query.`);
    return { name: v.name, label: v.label, type: "autocomplete", ...v.source, value: v.value };
  }
  const source: SelectSource = v.source
    ? { kind: "query", ...v.source }
    : { kind: "static", options: v.staticOptions.filter((o) => o.value !== "") };
  const value =
    source.kind === "static" && !source.options.some((o) => o.value === v.value) ? (source.options[0]?.value ?? v.value) : v.value;
  if (v.type === "multiselect") return { name: v.name, label: v.label, type: "multiselect", source, values: value ? [value] : [] };
  return { name: v.name, label: v.label, type: "select", source, value };
}

function pinToForcedConnection(target: unknown, forced: ForcedConnection): void {
  if (!target || typeof target !== "object" || Array.isArray(target)) return;
  Object.assign(target, { target: forced.target, dialect: forced.dialect, connections: [forced.name] });
}

async function usableVariables(plans: DashboardVariablePlan[], catalog: OnDemandCatalog, warnings: string[]): Promise<DashboardVariable[]> {
  const usable: DashboardVariable[] = [];
  for (const plan of plans) {
    try {
      if (plan.source) await canonicalizeAndValidateScope(plan.source, catalog);
      usable.push(toDashboardVariable(plan));
    } catch (e) {
      warnings.push(`Dropped variable "${plan.name}" — ${errorMessage(e)}`);
    }
  }
  return usable;
}

async function* verifiedVariables(
  variables: DashboardVariable[],
  opts: OutlineOptions,
  warnings: string[],
): AsyncGenerator<AiDashboardOutlineEvent, DashboardVariable[]> {
  const { actor, signal, scope, schemas } = opts;
  const testVariables = await resolveRealisticVariables(variables, actor, signal);
  async function check(variable: DashboardVariable, query: QueryItemQuery): Promise<Verification> {
    return heuristicCheck(query, testVariables, actor, signal, variableRequiredColumns(variable));
  }

  const checked: CheckedVariable[] = [];
  for (const variable of variables) {
    const query = variableQuery(variable);
    if (query) checked.push({ id: v7(), variable, query, verification: await check(variable, query) });
  }

  const broken = checked.filter((c) => c.verification.status === "broken");
  if (broken.length > 0) {
    yield { type: "phase", phase: "validating" };
    try {
      const fixes = yield* runFixAgent(
        broken.map((c) => ({
          id: c.id,
          title: c.variable.label,
          query: c.query,
          requiredColumns: variableRequiredColumns(c.variable),
          error: warningFor(c.verification),
        })),
        { scope, schemas, temperature: undefined, maxSteps: undefined, autoDetectRelations: undefined, hasVariables: true, signal },
      );
      for (const c of broken) {
        const fix = fixes.get(c.id);
        if (!fix) continue;
        c.variable = withVariableQuery(c.variable, fix);
        c.query = fix;
        c.verification = await check(c.variable, fix);
      }
    } catch (e) {
      if (signal.aborted) throw e;
      logAiError(e);
    }
  }

  const dropped = new Set<string>();
  for (const c of checked) {
    if (c.verification.status !== "broken") continue;
    dropped.add(c.variable.name);
    warnings.push(`Dropped filter "${c.variable.label}" — its options query still fails: ${warningFor(c.verification)}`);
  }
  const fixedByName = new Map(checked.map((c) => [c.variable.name, c.variable]));
  return variables.filter((v) => !dropped.has(v.name)).map((v) => fixedByName.get(v.name) ?? v);
}

export async function* planDashboardOutline(opts: OutlineOptions): AsyncGenerator<AiDashboardOutlineEvent, DashboardOutline> {
  const { prompt, scope, schemas, wantsDateRange, temperature, signal } = opts;
  const catalog = filterCatalogSchemas(await getCatalog({ connections: scope, signal }), scope, schemas);
  assertScopeIntrospectable(catalog, scope);
  const onDemandCatalog = new OnDemandCatalog(catalog, scope, { autoDetectRelations: false });
  const resolveConnectionName = await connectionNameResolver(catalog);
  const skeleton = buildSkeleton({ catalog, scope, question: prompt, budget: LLM_DASHBOARD_OUTLINE_CHAR_BUDGET, resolveConnectionName });
  const forced = resolveForcedConnection(catalog, scope);
  const rules = lines.dual(sqlRules(forced, false, false, false), outlineRules(isMongoPlan(forced), wantsDateRange));
  const today = todayInZone(await requestTimezone());

  if (skeleton.text) yield { type: "dbml", dbml: skeleton.text };
  yield {
    type: "tool_result",
    id: "initial_schema_context",
    name: "initial_schema_feed",
    summary: `Fed ${skeletonDetail(skeleton)} DBML schema (${countScopeTables(catalog, scope)} tables across ${scope.join(", ")}) to LLM`,
    output: { prompt, scope, schemas: schemas ?? "all", skeletonDetail: skeletonDetail(skeleton), systemRules: rules, today },
    dbml: skeleton.text || undefined,
  };
  yield { type: "phase", phase: "planning" };

  const outlineTool: Tool = tool({
    description: "Submit the dashboard outline: name, filters and one brief per panel.",
    inputSchema: guidedToolInput(wantsDateRange ? datedDashboardOutlineSchema : dashboardOutlineSchema),
  });
  const result = await generateText({
    model: getAiModel(),
    abortSignal: signal,
    temperature: temperature ?? LLM_DEFAULT_TEMPERATURE,
    system: systemMessages({ skeleton, rules, finalToolName: OUTLINE_TOOL_NAME, maxExplorationSteps: 1, today, followUp: false, forced }),
    messages: [{ role: "user", content: todayQuestion(today, prompt) }],
    tools: { [OUTLINE_TOOL_NAME]: outlineTool },
    toolChoice: { type: "tool", toolName: OUTLINE_TOOL_NAME },
  });
  logAiUsage(
    { tool: OUTLINE_TOOL_NAME, steps: result.steps.length, skeleton: skeletonDetail(skeleton) },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      cacheReadTokens: result.usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: result.usage.inputTokenDetails?.cacheWriteTokens,
    },
  );
  const call = result.toolCalls.find((c) => c.toolName === OUTLINE_TOOL_NAME);
  if (!call) throw new Error(`The model didn't return a dashboard outline (finish reason: ${result.finishReason}).`);

  const raw = toolInputObject(call.input, "dashboard outline");
  if (forced && Array.isArray(raw.variables)) {
    for (const v of raw.variables) if (v && typeof v === "object") pinToForcedConnection((v as Record<string, unknown>).source, forced);
  }
  const { outline, warnings } = parseDashboardOutline(raw);
  const candidates = await usableVariables(outline.variables, onDemandCatalog, warnings);
  const variables = yield* verifiedVariables(candidates, opts, warnings);

  return {
    name: outline.name,
    wantsDateRange,
    datetimeDefault: wantsDateRange ? outline.datetimeDefault : null,
    variables,
    panels: outline.panels.map((brief) => ({ ...brief, id: v7() })),
    warnings,
  };
}
