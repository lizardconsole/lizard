import { tool, hasToolCall, stepCountIs, type ModelMessage } from "ai";
import type { AiAgentEvent, AiDashboardPanelPlan, DashboardVariable, SelectSource } from "@/lib/types";
import {
  dashboardPlanSchema,
  datedDashboardPlanSchema,
  parseDashboardPlan,
  type DashboardPanelPlan,
  type DashboardVariablePlan,
} from "./plan-schema";
import { packPanels } from "@/lib/dashboard-layout";
import { AI_DASHBOARD_MAX_EXPLORATION_STEPS } from "@/config";
import { logAiUsage, logAiCall } from "@/lib/logger";
import { getAiModel } from "../provider";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "../tools";
import { buildSkeleton, skeletonCovers } from "../skeleton";
import { assertScopeIntrospectable, filterCatalogSchemas, connectionNameResolver } from "../catalog-text";
import { catalogToDbml } from "@/lib/introspect/dbml";
import { systemMessages } from "../prompts/system";
import { sqlRules, DASHBOARD_RULES, DATE_RANGE_RULE, NO_DATE_RANGE_RULE } from "../prompts/query";
import { toBlockSpec } from "../chart-plan";
import { withCacheBreakpoint, resolveForcedConnection, toolInputObject, type ForcedConnection } from "../agent";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import type { DatetimeRange } from "@/lib/date-presets";
import { getCatalog } from "@/lib/introspect/catalog";
import { generateText } from "../generate-text";

import { OnDemandCatalog } from "@/lib/introspect/scope-expansion";

function toDashboardVariable(v: DashboardVariablePlan): DashboardVariable {
  if (v.type === "text") return { name: v.name, label: v.label, type: "text", value: v.value };
  if (v.type === "autocomplete") {
    if (!v.source) throw new Error(`AI proposed autocomplete variable "${v.name}" with no source query.`);
    return { name: v.name, label: v.label, type: "autocomplete", ...v.source, value: v.value };
  }
  const source: SelectSource = v.source ? { kind: "query", ...v.source } : { kind: "static", options: v.staticOptions };
  const value =
    source.kind === "static" && !source.options.some((o) => o.value === v.value) ? (source.options[0]?.value ?? v.value) : v.value;
  const variable: DashboardVariable = {
    name: v.name,
    label: v.label,
    type: "select",
    source,
    value,
  };
  if (v.multi) {
    variable.multi = true;
    variable.values = [value];
  }
  return variable;
}

function toDashboardPanels(panels: DashboardPanelPlan[]): AiDashboardPanelPlan[] {
  const positions = packPanels(panels.map((p) => ({ w: p.w, h: p.h })));
  return panels.flatMap((p, i) => {
    const pos = positions[i];
    return pos ? [{ spec: toBlockSpec(p), ...pos, validationWarning: undefined }] : [];
  });
}

function pinToForcedConnection(target: unknown, forced: ForcedConnection): void {
  if (!target || typeof target !== "object") return;
  const entry = target as Record<string, unknown>;
  entry.target = forced.target;
  entry.dialect = forced.dialect;
  entry.connections = [forced.name];
}

export interface PlanningAgentOptions {
  autoDetectRelations: boolean | undefined;
  expandScope: boolean | undefined;
  wantsDateRange: boolean;
  maxExplorationSteps: number | undefined;
  temperature: number | undefined;
  signal: AbortSignal;
  initialMessages: ModelMessage[] | undefined;
  schemas: string[] | undefined;
}

export interface PlanningAgentResult {
  name: string;
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  wantsDateRange: boolean;
  datetimeDefault: DatetimeRange | null;
  planWarnings: string[];
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

const FINAL_TOOL_NAME = "submit_dashboard_plan";

export async function* runDashboardPlanningAgent(
  prompt: string,
  rawScope: string[],
  {
    autoDetectRelations = false,
    expandScope = false,
    wantsDateRange,
    maxExplorationSteps = AI_DASHBOARD_MAX_EXPLORATION_STEPS,
    temperature,
    signal,
    initialMessages,
    schemas,
  }: PlanningAgentOptions,
): AsyncGenerator<AiAgentEvent<never>, PlanningAgentResult> {
  const catalog = filterCatalogSchemas(await getCatalog({ scope: rawScope, signal }), rawScope, schemas);
  assertScopeIntrospectable(catalog, rawScope);
  const onDemandCatalog = new OnDemandCatalog(catalog, rawScope, { expandScope, autoDetectRelations });
  const resolveConnectionName = await connectionNameResolver(catalog);
  const skeleton = buildSkeleton({ catalog, scope: rawScope, resolveConnectionName });
  const forcedConnection = resolveForcedConnection(catalog, rawScope);
  const dateRangeRule = wantsDateRange ? DATE_RANGE_RULE : NO_DATE_RANGE_RULE;
  const extraSystemRules = `${sqlRules(expandScope ? null : forcedConnection, autoDetectRelations, false)}\n\nPlanning a WHOLE DASHBOARD. Additional rules:\n${DASHBOARD_RULES}${dateRangeRule}`;
  const today = todayInZone(await requestTimezone());

  const messages = initialMessages ?? [{ role: "user" as const, content: `Today: ${today}\n\n${prompt}` }];

  const tools = {
    ...createExplorationTools(onDemandCatalog, rawScope, autoDetectRelations, skeletonCovers({ skeleton, catalog })),
    [FINAL_TOOL_NAME]: tool({
      description: "Submit the finished dashboard plan.",
      inputSchema: wantsDateRange ? datedDashboardPlanSchema : dashboardPlanSchema,
    }),
  };

  const initialDbml = catalogToDbml(catalog, {
    scope: rawScope,
    resolveConnectionName,
  });
  if (initialDbml) {
    yield { type: "dbml", dbml: initialDbml };
  }

  const tableCount = catalog.connections
    .filter((c) => rawScope.includes(c.connectionName) || rawScope.includes(c.connectionId))
    .reduce((acc, c) => acc + (c.schemas?.reduce((sAcc, s) => sAcc + (s.tables?.length ?? 0), 0) ?? 0), 0);

  yield {
    type: "tool_result",
    id: "initial_schema_context",
    name: "initial_schema_feed",
    summary: `Fed initial ${skeleton.detail} schema (${tableCount} tables across ${rawScope.join(", ")}) to LLM`,
    output: {
      prompt,
      scope: rawScope,
      schemas: schemas ?? "all",
      skeletonDetail: skeleton.detail,
      skeletonText: skeleton.text,
      systemRules: extraSystemRules,
      today,
    },
    dbml: initialDbml || undefined,
  };

  yield { type: "phase", phase: "exploring" };

  const [resultPromise, progress] = generateText({
    model: getAiModel(),
    abortSignal: signal,
    system: systemMessages({
      skeleton,
      rules: extraSystemRules,
      finalToolName: FINAL_TOOL_NAME,
      maxExplorationSteps,
      today,
      followUp: !!initialMessages,
    }),
    messages,
    tools,
    temperature,
    stopWhen: [hasToolCall(FINAL_TOOL_NAME), stepCountIs(maxExplorationSteps)],
    prepareStep: ({ messages }) => (messages.length ? { messages: withCacheBreakpoint(messages) } : {}),
  });

  for await (const s of progress) {
    logAiCall({ tool: FINAL_TOOL_NAME, step: s.stepNumber }, s.request.messages, s.response.messages);
    for (const call of s.toolCalls) {
      if (call.toolName === FINAL_TOOL_NAME) continue;
      yield {
        type: "tool_call",
        id: call.toolCallId,
        name: call.toolName,
        label: await explorationToolLabel(call.toolName, call.input),
        input: call.input,
      };
    }
    for (const res of s.toolResults) {
      if (res.toolName === FINAL_TOOL_NAME) continue;
      const isDbmlOutput = typeof res.output === "string" && (res.output.includes("Table ") || res.output.includes("Ref:"));
      yield {
        type: "tool_result",
        id: res.toolCallId,
        name: res.toolName,
        summary: explorationToolSummary(res.toolName, res.output),
        output: res.output,
        dbml: isDbmlOutput ? String(res.output) : undefined,
      };
    }
  }

  const result = await resultPromise;
  logAiUsage(
    { tool: FINAL_TOOL_NAME, steps: result.steps.length, skeleton: skeleton.detail },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      cacheReadTokens: result.usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: result.usage.inputTokenDetails?.cacheWriteTokens,
    },
  );

  const finalCall = result.toolCalls.find((c) => c.toolName === FINAL_TOOL_NAME);
  if (!finalCall) {
    throw new Error(
      `AI couldn't settle on a dashboard within ${maxExplorationSteps} exploration steps — try again, or raise "Exploration steps" for a prompt spanning many tables.`,
    );
  }
  yield { type: "phase", phase: "planning" };
  const rawInput = toolInputObject(finalCall.input, "dashboard plan");
  if (forcedConnection && onDemandCatalog.dynamicConnections.size === 0) {
    if (Array.isArray(rawInput.panels)) {
      for (const p of rawInput.panels) pinToForcedConnection(p, forcedConnection);
    }
    if (Array.isArray(rawInput.variables)) {
      for (const v of rawInput.variables) {
        if (!v || typeof v !== "object") continue;
        pinToForcedConnection((v as Record<string, unknown>).source, forcedConnection);
      }
    }
  }
  const { plan: rawPlan, warnings: planWarnings } = parseDashboardPlan(rawInput);

  const nameToCanonical = new Map<string, string>();
  for (const c of onDemandCatalog.catalog.connections) {
    nameToCanonical.set(c.connectionId, c.connectionName);
    nameToCanonical.set(c.connectionName, c.connectionName);
    nameToCanonical.set(c.connectionName.toLowerCase(), c.connectionName);
  }

  for (const p of rawPlan.panels) {
    p.connections = p.connections.map((c) => nameToCanonical.get(c) ?? nameToCanonical.get(c.toLowerCase()) ?? c);
  }
  for (const v of rawPlan.variables) {
    if (v.source && "connections" in v.source && Array.isArray(v.source.connections)) {
      v.source.connections = v.source.connections.map((c: string) => nameToCanonical.get(c) ?? nameToCanonical.get(c.toLowerCase()) ?? c);
    }
  }

  const known = new Set(await onDemandCatalog.allInScopeConnections());
  const unknownIn = (connections: string[]) => connections.filter((c) => !known.has(c));
  const panels = rawPlan.panels.filter((p) => {
    const unknown = unknownIn(p.connections);
    if (unknown.length === 0) return true;
    planWarnings.push(`Dropped panel "${p.title}" — unknown connection(s): ${unknown.join(", ")}.`);
    return false;
  });
  if (panels.length === 0) {
    throw new Error(`AI returned no usable panels. ${planWarnings.join(" ")}`);
  }
  const variables = rawPlan.variables.filter((v) => {
    const unknown = unknownIn(v.source?.connections ?? []);
    if (unknown.length === 0) return true;
    planWarnings.push(`Dropped variable "${v.name}" — unknown connection(s): ${unknown.join(", ")}.`);
    return false;
  });

  return {
    name: rawPlan.name,
    panels: toDashboardPanels(panels),
    variables: variables.map(toDashboardVariable),
    wantsDateRange,
    datetimeDefault: wantsDateRange ? rawPlan.datetimeDefault : null,
    planWarnings,
    responseMessages: result.responseMessages,
    finalToolCallId: finalCall.toolCallId,
  };
}
