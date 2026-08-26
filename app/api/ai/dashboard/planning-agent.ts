import { z } from "zod";
import { tool, hasToolCall, stepCountIs, type ModelMessage } from "ai";
import type { AiAgentEvent, AiDashboardPanelPlan, DashboardVariable, SelectSource } from "@/lib/types";
import { querySourceFieldsSchema } from "@/lib/schemas/dashboard";
import { packPanels } from "@/lib/dashboard-layout";
import { AI_DASHBOARD_MAX_EXPLORATION_STEPS } from "@/config";
import { logAiUsage, logAiCall } from "@/lib/logger";
import { getAiModel } from "../provider";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "../tools";
import { buildSkeleton } from "../skeleton";
import { filterCatalogSchemas } from "../catalog-text";
import { systemPrompt } from "../prompts/system";
import { sqlRules, DASHBOARD_RULES } from "../prompts/query";
import { chartPlanSchema, toBlockSpec } from "../chart-plan";
import { CACHE_CONTROL, withCacheBreakpoint, resolveForcedConnection } from "../agent";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { getCatalog } from "@/lib/introspect/catalog";
import { generateText } from "../generate-text";

const variableName = z.string().regex(/^\w+$/, "Name must be letters, numbers, or underscore");

const dashboardPanelPlanSchema = chartPlanSchema.extend({
  w: z.number().int().min(2).max(12),
  h: z.number().int().min(3).max(16),
});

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

export interface PlanningAgentOptions {
  autoDetectRelations?: boolean;
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  schemas?: string[];
}

export interface PlanningAgentResult {
  name: string;
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  wantsDateRange: boolean;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
}

const FINAL_TOOL_NAME = "submit_dashboard_plan";

export async function* runDashboardPlanningAgent(
  prompt: string,
  scope: string[],
  { autoDetectRelations = false, signal, initialMessages, schemas }: PlanningAgentOptions,
): AsyncGenerator<AiAgentEvent<never>, PlanningAgentResult> {
  const catalog = filterCatalogSchemas(await getCatalog({ scope }), scope, schemas);
  const skeleton = buildSkeleton(catalog, scope);
  const forcedConnection = resolveForcedConnection(catalog, scope);
  const extraSystemRules = `${sqlRules(forcedConnection, autoDetectRelations, false)}\n\nPlanning a WHOLE DASHBOARD. Additional rules:\n${DASHBOARD_RULES}`;
  const today = todayInZone(await requestTimezone());

  const messages = initialMessages ?? [{ role: "user" as const, content: `Today: ${today}\n\n${prompt}` }];

  const tools = {
    ...createExplorationTools(catalog, scope, autoDetectRelations),
    [FINAL_TOOL_NAME]: tool({ description: "Submit the finished dashboard plan.", inputSchema: dashboardPlanSchema }),
  };

  yield { type: "phase", phase: "exploring" };

  const [resultPromise, progress] = generateText({
    model: getAiModel(),
    abortSignal: signal,
    system: [
      {
        role: "system",
        content: systemPrompt(skeleton, extraSystemRules, FINAL_TOOL_NAME),
        providerOptions: {
          anthropic: { cacheControl: CACHE_CONTROL },
          google: { thinking: { type: "disabled" } },
        },
      },
      ...(initialMessages
        ? [
            {
              role: "system" as const,
              content:
                "messages may include earlier turns from this conversation. Treat the latest user message as a follow-up to them — same tables/scope/filters as before unless it says otherwise.",
            },
          ]
        : []),
    ],
    messages,
    tools,
    stopWhen: [hasToolCall(FINAL_TOOL_NAME), stepCountIs(AI_DASHBOARD_MAX_EXPLORATION_STEPS)],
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
        label: explorationToolLabel(call.toolName, call.input),
      };
    }
    for (const res of s.toolResults) {
      if (res.toolName === FINAL_TOOL_NAME) continue;
      yield {
        type: "tool_result",
        id: res.toolCallId,
        name: res.toolName,
        summary: explorationToolSummary(res.toolName, res.output),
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
      `AI couldn't settle on a dashboard after ${AI_DASHBOARD_MAX_EXPLORATION_STEPS} exploration steps — try a more specific prompt.`,
    );
  }
  yield { type: "phase", phase: "planning" };
  const rawInput = finalCall.input as Record<string, unknown>;
  if (forcedConnection && Array.isArray(rawInput.panels)) {
    for (const p of rawInput.panels) {
      if (!p || typeof p !== "object") continue;
      const panel = p as Record<string, unknown>;
      panel.target = forcedConnection.target;
      panel.dialect = forcedConnection.dialect;
      panel.connections = [forcedConnection.name];
    }
  }
  const rawPlan = dashboardPlanSchema.parse(rawInput);

  return {
    name: rawPlan.name,
    panels: toDashboardPanels(rawPlan.panels),
    variables: rawPlan.variables.map(toDashboardVariable),
    wantsDateRange: rawPlan.wantsDateRange,
    responseMessages: result.responseMessages,
    finalToolCallId: finalCall.toolCallId,
  };
}
