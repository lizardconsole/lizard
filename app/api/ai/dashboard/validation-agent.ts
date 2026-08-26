import { tool, hasToolCall, stepCountIs } from "ai";
import { z } from "zod";
import type { AiAgentEvent, AiDashboardPanelPlan, DashboardVariable } from "@/lib/types";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { getCatalog } from "@/lib/introspect/catalog";
import { createSearchSchemaTool, searchSchemaLabel, searchSchemaSummary } from "../tools/search-schema";
import { createDescribeTableTool, describeTableLabel } from "../tools/describe-table";
import { createValidatePanelTool, validatePanelLabel, validatePanelSummary } from "../tools/validate-panel";
import { createValidateVariableTool, validateVariableLabel, validateVariableSummary } from "../tools/validate-variable";
import { runGuardedQuery } from "@/lib/execute";
import { substituteVariables } from "@/lib/dashboard-variables";
import { getAiModel } from "../provider";
import { logAiCall, logAiUsage } from "@/lib/logger";
import { AI_PANEL_FIX_MAX_STEPS } from "@/config";
import { generateText } from "../generate-text";

type QueryItemQuery = z.infer<typeof querySpecSchema>;

interface QueryItem {
  id: string;
  title: string;
  query: QueryItemQuery;
}

function variableQuery(v: DashboardVariable): QueryItemQuery | null {
  if (v.type === "autocomplete")
    return { target: v.target, connections: v.connections, sql: v.sql, dialect: v.dialect };
  if (v.type === "select" && v.source.kind === "query") {
    return { target: v.source.target, connections: v.source.connections, sql: v.source.sql, dialect: v.source.dialect };
  }
  return null;
}

function withVariableQuery(v: DashboardVariable, query: QueryItemQuery): DashboardVariable {
  if (v.type === "autocomplete") return { ...v, ...query };
  if (v.type === "select" && v.source.kind === "query") return { ...v, source: { ...v.source, ...query } };
  return v;
}

async function tryExecute(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: string,
  signal: AbortSignal,
): Promise<string | null> {
  const substituted = substituteVariables(query.sql, [
    ...variables,
    { name: "q", label: "Search", type: "text", value: "test" },
  ]);
  try {
    await runGuardedQuery({ ...query, sql: substituted }, { actor, signal });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const fixesSchema = z.object({
  fixes: z.array(querySpecSchema.extend({ id: z.string() })),
});

const FINAL_TOOL_NAME = "submit_fixes";

function toolCallLabel(name: string, input: unknown): string {
  switch (name) {
    case "validate_panel":
      return validatePanelLabel(input as { title?: string });
    case "validate_variable":
      return validateVariableLabel(input as { label?: string });
    case "search_schema":
      return searchSchemaLabel(input as { queries?: string[] });
    case "describe_table":
      return describeTableLabel(input as { connection?: string; schema?: string; table?: string });
    default:
      return name;
  }
}

function toolResultSummary(name: string, output: unknown): string {
  switch (name) {
    case "validate_panel":
      return validatePanelSummary(output);
    case "validate_variable":
      return validateVariableSummary(output);
    case "search_schema":
      return searchSchemaSummary(output);
    default:
      return "done";
  }
}

export interface ValidateAndFixResult {
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  variableWarnings: { name: string; error: string }[];
}

export async function* validateAndFixDashboard(
  rawPanels: AiDashboardPanelPlan[],
  variables: DashboardVariable[],
  scope: string[],
  actor: string,
  signal: AbortSignal,
): AsyncGenerator<AiAgentEvent<never>, ValidateAndFixResult> {
  const variableItems: QueryItem[] = [];
  const variableItemIds = new Map<number, string>();
  variables.forEach((v, i) => {
    const q = variableQuery(v);
    if (!q) return;
    const id = `var-${i}`;
    variableItems.push({ id, title: v.label, query: q });
    variableItemIds.set(i, id);
  });
  const panelItemIds = rawPanels.map((_, i) => `panel-${i}`);
  const panelItems: QueryItem[] = rawPanels.map((p, i) => ({
    id: panelItemIds[i],
    title: p.spec.title,
    query: p.spec.query,
  }));
  const items = [...panelItems, ...variableItems];

  const byId = new Map<string, { query: QueryItemQuery; ok: boolean; error?: string }>();
  if (items.length > 0) {
    const catalog = await getCatalog({ scope });
    const tools = {
      validate_panel: createValidatePanelTool(variables, actor),
      validate_variable: createValidateVariableTool(variables, actor),
      search_schema: createSearchSchemaTool(catalog, scope),
      describe_table: createDescribeTableTool(catalog),
      [FINAL_TOOL_NAME]: tool({
        description:
          "Submit corrected target/connections/sql/dialect only for the ids that were invalid and you fixed, matching the id listed for each panel/variable. Call with an empty fixes array once everything validates.",
        inputSchema: fixesSchema,
      }),
    };

    const [resultPromise, progress] = generateText({
      model: getAiModel(),
      abortSignal: signal,
      system:
        'Validate and fix a whole dashboard before it ships: both its panels and its variables\' own source queries. ${var} tokens are substituted before running — leave them unless they\'re the bug. SELECT only, one statement, no comments/semicolons. Call validate_panel for every id under "panels" below, and validate_variable for every id under "variables" — batch several per turn each, they\'re independent. For anything invalid, use search_schema/describe_table to find the real column/table/connection names, then call submit_fixes once with corrected target/connections/sql/dialect for just the ids you changed.',
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            panels: panelItems.map(({ id, title, query }) => ({ id, title, ...query })),
            variables: variableItems.map(({ id, title, query }) => ({ id, label: title, ...query })),
          }),
        },
      ],
      tools,
      stopWhen: [hasToolCall(FINAL_TOOL_NAME), stepCountIs(AI_PANEL_FIX_MAX_STEPS)],
    });

    for await (const s of progress) {
      logAiCall({ tool: FINAL_TOOL_NAME, step: s.stepNumber }, s.request.messages, s.response.messages);
      for (const call of s.toolCalls) {
        if (call.toolName === FINAL_TOOL_NAME) continue;
        yield {
          type: "tool_call",
          id: call.toolCallId,
          name: call.toolName,
          label: toolCallLabel(call.toolName, call.input),
        };
      }
      for (const res of s.toolResults) {
        if (res.toolName === FINAL_TOOL_NAME) continue;
        yield {
          type: "tool_result",
          id: res.toolCallId,
          name: res.toolName,
          summary: toolResultSummary(res.toolName, res.output),
        };
      }
    }

    const result = await resultPromise;
    logAiUsage(
      { tool: FINAL_TOOL_NAME, steps: result.steps.length },
      {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
      },
    );

    const call = result.toolCalls.find((c) => c.toolName === FINAL_TOOL_NAME);
    const fixes = new Map<string, QueryItemQuery>();
    if (call) {
      const parsed = fixesSchema.safeParse(call.input);
      if (parsed.success) {
        for (const f of parsed.data.fixes) {
          fixes.set(f.id, { target: f.target, connections: f.connections, sql: f.sql, dialect: f.dialect });
        }
      }
    }

    for (const item of items) {
      const query = fixes.get(item.id) ?? item.query;
      const error = await tryExecute(query, variables, actor, signal);
      byId.set(item.id, { query, ok: !error, error: error ?? undefined });
    }
  }

  const variableWarnings: { name: string; error: string }[] = [];
  variables.forEach((v, i) => {
    const id = variableItemIds.get(i);
    const r = id && byId.get(id);
    if (!r) return;
    variables[i] = withVariableQuery(v, r.query);
    if (!r.ok) variableWarnings.push({ name: v.name, error: r.error ?? "still invalid" });
  });

  const panels: AiDashboardPanelPlan[] = rawPanels.map((p, i) => {
    const r = byId.get(panelItemIds[i]);
    if (!r) return p;
    return {
      ...p,
      spec: r.query === p.spec.query ? p.spec : { ...p.spec, query: r.query },
      validationWarning: r.ok ? undefined : r.error,
    };
  });

  return { panels, variables, variableWarnings };
}
