import { tool, hasToolCall, stepCountIs } from "ai";
import { z } from "zod";
import type { AiAgentEvent, AiDashboardPanelPlan, DashboardVariable } from "@/lib/types";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { getCatalog } from "@/lib/introspect/catalog";
import { filterCatalogSchemas } from "../catalog-text";
import { resolveForcedConnection, toolInput } from "../agent";
import {
  createSearchTableOrColumnTool,
  searchTableOrColumnLabel,
  searchTableOrColumnSummary,
} from "../tools/search-table-or-column";
import {
  createDescribeTableTool,
  describeTableLabel,
  describeTableSummary,
  type TableRef,
} from "../tools/describe-table";
import { runGuardedQuery } from "@/lib/execute";
import {
  substituteVariables,
  withAiValidationProbes,
  withEmptyValidationProbes,
  referencesVariable,
} from "@/lib/dashboard-variables";
import { getAiModel } from "../provider";
import { logAiCall, logAiError, logAiUsage } from "@/lib/logger";
import { AI_PANEL_FIX_MAX_STEPS, AI_DASHBOARD_FIX_MAX_RETRIES, AI_DASHBOARD_VALIDATION_CONCURRENCY } from "@/config";
import { generateText } from "../generate-text";
import { mapWithConcurrency } from "@/lib/concurrency";
import { VERIFIED_OK, verificationFor, warningFor, type BrokenVerification, type Verification } from "./verification";
import { idfy, randomId } from "@/lib/id";

export type QueryItemQuery = z.infer<typeof querySpecSchema>;

export interface QueryItem {
  id: string;
  title: string;
  query: QueryItemQuery;
  requiredColumns?: string[];
}

function panelRequiredColumns(panel: AiDashboardPanelPlan): string[] {
  const { view } = panel.spec;
  if (view.kind === "chart") {
    return [view.xField, ...view.yFields, view.seriesField].filter((c): c is string => !!c);
  }
  if (view.kind === "table") return view.columns ?? [];
  return [];
}

function variableQuery(v: DashboardVariable): QueryItemQuery | null {
  if (v.type === "autocomplete")
    return { target: v.target, connections: v.connections, sql: v.sql, dialect: v.dialect };
  if (v.type === "select" && v.source.kind === "query") {
    return { target: v.source.target, connections: v.source.connections, sql: v.source.sql, dialect: v.source.dialect };
  }
  return null;
}

function variableRequiredColumns(v: DashboardVariable): string[] {
  if (v.type === "autocomplete") return [v.valueField, v.labelField].filter((f): f is string => f != null);
  if (v.type === "select" && v.source.kind === "query") {
    return [v.source.valueField, v.source.labelField].filter((f): f is string => f != null);
  }
  return [];
}

function withVariableQuery(v: DashboardVariable, query: QueryItemQuery): DashboardVariable {
  if (v.type === "autocomplete") return { ...v, ...query };
  if (v.type === "select" && v.source.kind === "query") return { ...v, source: { ...v.source, ...query } };
  return v;
}

function variableSourceSql(v: DashboardVariable): string | null {
  if (v.type === "autocomplete") return v.sql;
  if (v.type === "select" && v.source.kind === "query") return v.source.sql;
  return null;
}

// A variable can be "used" without any panel referencing it directly — a
// cascading select's own source SQL can filter by another variable (e.g.
// "office" narrowed by "${region}"). Pruning on panel references alone would
// drop "region" and leave "office" with a dangling, unresolvable token.
// Panel-referenced variables seed the set; anything referenced from an
// already-kept variable's own source SQL is pulled in transitively.
function pruneUnusedVariables(variables: DashboardVariable[], panels: AiDashboardPanelPlan[]): DashboardVariable[] {
  const byName = new Map(variables.map((v) => [v.name, v]));
  const used = new Set(
    variables.filter((v) => panels.some((p) => referencesVariable(p.spec.query.sql, v.name))).map((v) => v.name),
  );
  const queue = [...used];
  while (queue.length > 0) {
    const variable = byName.get(queue.pop()!);
    const sql = variable && variableSourceSql(variable);
    if (!sql) continue;
    for (const v of variables) {
      if (!used.has(v.name) && referencesVariable(sql, v.name)) {
        used.add(v.name);
        queue.push(v.name);
      }
    }
  }
  return variables.filter((v) => used.has(v.name));
}

async function tryExecute(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: string,
  signal: AbortSignal,
  requiredColumns: string[] = [],
): Promise<Verification> {
  const substituted = substituteVariables(query.sql, variables);
  try {
    const result = await runGuardedQuery({ ...query, sql: substituted, maxRows: 1 }, { actor, signal });
    if (requiredColumns.length > 0) {
      const columns = new Set(result.columns.map((c) => c.name));
      const missing = requiredColumns.filter((c) => !columns.has(c));
      if (missing.length > 0) {
        const has = [...columns].join(", ") || "none";
        return {
          status: "broken",
          error: `Query ran but is missing expected column(s): ${missing.join(", ")} (has: ${has})`,
        };
      }
    }
    return VERIFIED_OK;
  } catch (e) {
    if (signal.aborted) throw e;
    return verificationFor(e);
  }
}

async function heuristicCheck(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: string,
  signal: AbortSignal,
  requiredColumns: string[] = [],
): Promise<Verification> {
  const engaged = await tryExecute(query, withAiValidationProbes(variables), actor, signal, requiredColumns);
  if (engaged.status === "broken") return engaged;
  const empty = await tryExecute(query, withEmptyValidationProbes(variables), actor, signal, requiredColumns);
  if (empty.status === "broken") return empty;
  return engaged.status === "unverified" ? engaged : empty;
}

async function heuristicCheckAll(
  items: QueryItem[],
  variables: DashboardVariable[],
  actor: string,
  signal: AbortSignal,
): Promise<Map<string, Verification>> {
  const problems = new Map<string, Verification>();
  const checked = await mapWithConcurrency(items, AI_DASHBOARD_VALIDATION_CONCURRENCY, (item) =>
    heuristicCheck(item.query, variables, actor, signal, item.requiredColumns),
  );
  items.forEach((item, i) => {
    if (checked[i].status !== "ok") problems.set(item.id, checked[i]);
  });
  return problems;
}

// The first column(s) of the first `limit` rows — good enough to stand in
// for "values that actually exist," not meant to be a representative sample.
async function fetchSampleValues(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: string,
  signal: AbortSignal,
  limit: number,
): Promise<string[]> {
  const substituted = substituteVariables(query.sql, withAiValidationProbes(variables));
  try {
    const result = await runGuardedQuery({ ...query, sql: substituted, maxRows: limit }, { actor, signal });
    return result.rows
      .slice(0, limit)
      .map((row) => Object.values(row)[0])
      .filter((v): v is NonNullable<typeof v> => v != null)
      .map(String);
  } catch {
    return [];
  }
}

function multiTestValues(samples: string[]): { values: string[]; value: string } {
  const values = samples.length ? samples : [randomId()];
  return { values, value: values[0] };
}

async function resolveRealisticVariables(
  variables: DashboardVariable[],
  actor: string,
  signal: AbortSignal,
): Promise<DashboardVariable[]> {
  return mapWithConcurrency(variables, AI_DASHBOARD_VALIDATION_CONCURRENCY, async (v): Promise<DashboardVariable> => {
    if (v.type === "text") return v.value ? v : { ...v, value: randomId() };
    if (v.type === "select" && v.source.kind === "static") {
      const options = v.source.options;
      if (v.multi) return { ...v, ...multiTestValues(options.slice(0, 2).map((o) => o.value)) };
      return { ...v, value: options[0]?.value || randomId() };
    }
    if (v.type === "select" || v.type === "autocomplete") {
      const query = variableQuery(v);
      if (!query) return v;
      if (v.type === "select" && v.multi) {
        const samples = await fetchSampleValues(query, variables, actor, signal, 2);
        return { ...v, ...multiTestValues(samples) };
      }
      const [sample] = await fetchSampleValues(query, variables, actor, signal, 1);
      return { ...v, value: sample ?? randomId() };
    }
    return v;
  });
}

const fixesSchema = z.object({
  fixes: z.array(querySpecSchema.extend({ id: z.string() })),
});

const FINAL_TOOL_NAME = "submit_fixes";

export interface FixAgentOptions {
  scope: string[];
  schemas?: string[];
  temperature?: number;
  maxSteps?: number;
  signal: AbortSignal;
}

function toolCallLabel(name: string, input: unknown): string {
  switch (name) {
    case "search_table_or_column":
      return searchTableOrColumnLabel(input as { queries?: string[] });
    case "describe_table":
      return describeTableLabel(input as { tables?: TableRef[] });
    default:
      return name;
  }
}

function toolResultSummary(name: string, output: unknown): string {
  switch (name) {
    case "search_table_or_column":
      return searchTableOrColumnSummary(output);
    case "describe_table":
      return describeTableSummary(output);
    default:
      return "done";
  }
}

export async function* runFixAgent(
  failing: (QueryItem & { error: string })[],
  { scope, schemas, temperature, maxSteps, signal }: FixAgentOptions,
): AsyncGenerator<AiAgentEvent<never>, Map<string, QueryItemQuery>> {
  const catalog = filterCatalogSchemas(await getCatalog({ scope }), scope, schemas);
  const tools = {
    search_table_or_column: createSearchTableOrColumnTool(catalog, scope),
    describe_table: createDescribeTableTool(catalog),
    [FINAL_TOOL_NAME]: tool({
      description: "Submit corrected target/connections/sql/dialect for every id listed below.",
      inputSchema: fixesSchema,
    }),
  };

  const [resultPromise, progress] = generateText({
    model: getAiModel(),
    abortSignal: signal,
    temperature,
    system:
      "Fix broken dashboard queries — each one below failed with a real execution error. \${var} tokens are substituted before running — leave them unless they're the bug. SELECT only, one statement, no comments/semicolons. Some items list requiredColumns — the query's output must include exactly those column names (alias with AS if needed); a query that runs but is missing one is still broken. Use search_table_or_column/describe_table to find the real column/table/connection names, then call submit_fixes once with corrected target/connections/sql/dialect for every id.",
    messages: [
      {
        role: "user",
        content: JSON.stringify(
          failing.map(({ id, title, query, error, requiredColumns }) => ({
            id,
            title,
            ...query,
            requiredColumns,
            error,
          })),
        ),
      },
    ],
    tools,
    stopWhen: [hasToolCall(FINAL_TOOL_NAME), stepCountIs(maxSteps ?? AI_PANEL_FIX_MAX_STEPS)],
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
    const parsed = toolInput(fixesSchema).safeParse(call.input);
    if (parsed.success) {
      const forced = resolveForcedConnection(catalog, scope);
      for (const f of parsed.data.fixes) {
        fixes.set(f.id, {
          sql: f.sql,
          target: forced?.target ?? f.target,
          dialect: forced?.dialect ?? f.dialect,
          connections: forced ? [forced.name] : f.connections,
        });
      }
    }
  }
  return fixes;
}

export interface ValidateAndFixResult {
  panels: AiDashboardPanelPlan[];
  variables: DashboardVariable[];
  variableWarnings: { name: string; error: string }[];
}

export interface ValidateAndFixOptions {
  scope: string[];
  actor: string;
  signal: AbortSignal;
  schemas?: string[];
}

export async function* validateAndFixDashboard(
  rawPanels: AiDashboardPanelPlan[],
  variables: DashboardVariable[],
  { scope, actor, signal, schemas }: ValidateAndFixOptions,
): AsyncGenerator<AiAgentEvent<never>, ValidateAndFixResult> {
  const variableEntries = variables
    .map((v, i) => ({ i, title: v.label, query: variableQuery(v), requiredColumns: variableRequiredColumns(v) }))
    .filter(
      (e): e is { i: number; title: string; query: QueryItemQuery; requiredColumns: string[] } => e.query !== null,
    );
  const variableItems = idfy(
    variableEntries.map(({ title, query, requiredColumns }) => ({ title, query, requiredColumns })),
  );
  const variableItemIds = new Map(variableEntries.map((e, idx) => [e.i, variableItems[idx].id]));

  const panelItems = idfy(
    rawPanels.map((p) => ({ title: p.spec.title, query: p.spec.query, requiredColumns: panelRequiredColumns(p) })),
  );
  const panelItemIds = panelItems.map((it) => it.id);

  const testVariables = await resolveRealisticVariables(variables, actor, signal);

  const current = new Map([...panelItems, ...variableItems].map((item) => [item.id, item]));
  yield { type: "phase", phase: "validating" };
  let problems = await heuristicCheckAll([...current.values()], testVariables, actor, signal);

  for (let attempt = 0; attempt < AI_DASHBOARD_FIX_MAX_RETRIES; attempt++) {
    const broken = problems
      .entries()
      .filter((entry): entry is [string, BrokenVerification] => entry[1].status === "broken")
      .toArray();
    if (broken.length === 0) break;
    const failing = broken.map(([id, v]) => ({ ...current.get(id)!, error: v.error }));
    try {
      const fixes = yield* runFixAgent(failing, { scope, schemas, signal });
      for (const [id, query] of fixes) {
        const existing = current.get(id);
        if (existing) current.set(id, { ...existing, query });
      }
    } catch (e) {
      if (signal.aborted) throw e;
      logAiError(e);
    }
    yield { type: "phase", phase: "validating" };
    problems = await heuristicCheckAll([...current.values()], testVariables, actor, signal);
  }

  const byId = new Map(
    [...current.values()].map((item) => {
      const problem = problems.get(item.id);
      return [item.id, { query: item.query, ok: !problem, error: problem && warningFor(problem) }] as const;
    }),
  );

  const fixedVariables = variables.map((v, i) => {
    const id = variableItemIds.get(i);
    const r = id && byId.get(id);
    return r ? withVariableQuery(v, r.query) : v;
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

  // Re-checked here rather than right after planning: the fix loop above can
  // rewrite panel SQL, which can just as easily drop a variable's only
  // remaining reference (leaving a zombie filter control) as it can — if
  // pruned too early instead — leave a fix nowhere to reference the variable
  // it was trying to reintroduce (a dangling ${name} token with no way back).
  const usedVariables = pruneUnusedVariables(fixedVariables, panels);
  const usedNames = new Set(usedVariables.map((v) => v.name));

  const variableWarnings: { name: string; error: string }[] = [];
  variables.forEach((v, i) => {
    if (!usedNames.has(v.name)) return;
    const id = variableItemIds.get(i);
    const r = id && byId.get(id);
    if (r && !r.ok) variableWarnings.push({ name: v.name, error: r.error ?? "still invalid" });
  });

  return { panels, variables: usedVariables, variableWarnings };
}
