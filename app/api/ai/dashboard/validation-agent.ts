import { tool, hasToolCall, stepCountIs } from "ai";
import { z } from "zod";
import type { AiAgentEvent, BlockSpec, DashboardVariable } from "@/lib/types";
import type { Actor } from "@/lib/auth/actor";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { queryDialectSchema } from "@/lib/schemas/dashboard";
import { getCatalog } from "@/lib/introspect/catalog";
import { assertScopeIntrospectable, filterCatalogSchemas, connectionNameResolver } from "../catalog-text";
import {
  type ForcedConnection,
  toolInput,
  resolveForcedConnection,
  canonicalizeAndValidateScope,
  prepareBudgetedStep,
  countScopeTables,
  toolDBMLOutput,
  toolInputObject,
  guidedToolInput,
} from "../agent";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "../tools";
import { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { fixAgentSystemMessages } from "./prompts";
import { buildSkeleton, skeletonCovers, skeletonDetail } from "../skeleton";
import { runGuardedQuery } from "@/lib/execute";
import {
  hasOptionList,
  MissingVariablesError,
  substituteVariables,
  withAiValidationProbes,
  withEmptyValidationProbes,
} from "@/lib/dashboard-variables";
import { getAiModel } from "../provider";
import { logAiCall, logAiError, logAiUsage } from "@/lib/logger";
import { LLM_PANEL_FIX_MAX_STEPS, LLM_DASHBOARD_VALIDATION_CONCURRENCY } from "@/config";
import { generateText } from "../generate-text";
import { mapWithConcurrency } from "@/lib/concurrency";
import { VERIFIED_OK, verificationFor, type Verification } from "./verification";
import { v7 } from "@/lib/uuid";

export const runnableQuerySchema = querySpecSchema.extend({ connections: z.array(z.string()).min(1) });

export type QueryItemQuery = z.infer<typeof runnableQuerySchema>;

export interface QueryItem {
  id: string;
  title: string;
  query: QueryItemQuery;
  requiredColumns: string[] | undefined;
}

export function panelRequiredColumns({ view }: BlockSpec): string[] {
  if (view.kind === "chart") {
    return [view.xField, ...view.yFields, view.seriesField].filter((c): c is string => !!c);
  }
  if (view.kind === "table") return view.columns ?? [];
  if (view.kind === "html") return [view.field];
  return [];
}

export function variableQuery(v: DashboardVariable): QueryItemQuery | null {
  if (v.type === "autocomplete") return { target: v.target, connections: v.connections, sql: v.sql, dialect: v.dialect };
  if (hasOptionList(v) && v.source.kind === "query") {
    return { target: v.source.target, connections: v.source.connections, sql: v.source.sql, dialect: v.source.dialect };
  }
  return null;
}

export function variableRequiredColumns(v: DashboardVariable): string[] {
  if (v.type === "autocomplete") return [v.valueField, v.labelField].filter((f): f is string => f != null);
  if (hasOptionList(v) && v.source.kind === "query") {
    return [v.source.valueField, v.source.labelField].filter((f): f is string => f != null);
  }
  return [];
}

export function withVariableQuery(v: DashboardVariable, query: QueryItemQuery): DashboardVariable {
  if (v.type === "autocomplete") return { ...v, ...query };
  if (hasOptionList(v) && v.source.kind === "query") return { ...v, source: { ...v.source, ...query } };
  return v;
}

async function tryExecute(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: Actor,
  signal: AbortSignal,
  requiredColumns: string[] = [],
): Promise<Verification> {
  try {
    const substituted = substituteVariables(query.sql, variables, query.dialect);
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
    if (e instanceof MissingVariablesError) return VERIFIED_OK;
    return verificationFor(e);
  }
}

export async function heuristicCheck(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: Actor,
  signal: AbortSignal,
  requiredColumns: string[] = [],
): Promise<Verification> {
  const engaged = await tryExecute(query, withAiValidationProbes(variables), actor, signal, requiredColumns);
  if (engaged.status === "broken") return engaged;
  const empty = await tryExecute(query, withEmptyValidationProbes(variables), actor, signal, requiredColumns);
  if (empty.status === "broken") return empty;
  return engaged.status === "unverified" ? engaged : empty;
}

async function fetchSampleValues(
  query: QueryItemQuery,
  variables: DashboardVariable[],
  actor: Actor,
  signal: AbortSignal,
  limit: number,
): Promise<string[]> {
  try {
    const substituted = substituteVariables(query.sql, withAiValidationProbes(variables), query.dialect);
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

function testValues(samples: string[]): string[] {
  return samples.length ? samples : [v7()];
}

export async function resolveRealisticVariables(
  variables: DashboardVariable[],
  actor: Actor,
  signal: AbortSignal,
): Promise<DashboardVariable[]> {
  return mapWithConcurrency(variables, LLM_DASHBOARD_VALIDATION_CONCURRENCY, async (v): Promise<DashboardVariable> => {
    if (v.type === "text") return v.value ? v : { ...v, value: v7() };
    if (v.type === "number") return v.value ? v : { ...v, value: "1" };
    if (hasOptionList(v) && v.source.kind === "static") {
      const options = v.source.options;
      if (v.type === "multiselect") return { ...v, values: testValues(options.slice(0, 2).map((o) => o.value)) };
      return { ...v, value: options[0]?.value || v7() };
    }
    if (hasOptionList(v) || v.type === "autocomplete") {
      const query = variableQuery(v);
      if (!query) return v;
      if (v.type === "multiselect") return { ...v, values: testValues(await fetchSampleValues(query, variables, actor, signal, 2)) };
      const [sample] = await fetchSampleValues(query, variables, actor, signal, 1);
      return { ...v, value: sample ?? v7() };
    }
    return v;
  });
}

const fixSchema = runnableQuerySchema.extend({ id: z.string(), dialect: queryDialectSchema });

const fixesSchema = z.object({
  fixes: z.array(fixSchema),
});

const fixEntriesSchema = toolInput(z.array(z.record(z.string(), z.unknown()))).catch([]);

type FailingItem = QueryItem & { error: string };

function fixedItem(failing: FailingItem[], entry: Record<string, unknown>): FailingItem | undefined {
  if (failing.length === 1) return failing[0];
  return failing.find((f) => f.id === entry.id);
}

function fixConnection(failing: FailingItem[], forced: ForcedConnection | null): ForcedConnection | null {
  if (forced?.dialect !== "mongo") return forced;
  if (failing.some((f) => f.query.dialect === "mongo")) return forced;
  return { name: forced.name, target: "federated", dialect: "duckdb" };
}

const FINAL_TOOL_NAME = "submit_fixes";

export interface FixAgentOptions {
  scope: string[];
  schemas: string[] | undefined;
  temperature: number | undefined;
  maxSteps: number | undefined;
  autoDetectRelations: boolean | undefined;
  hasVariables: boolean;
  signal: AbortSignal;
}

export async function* runFixAgent(
  failing: FailingItem[],
  { scope, schemas, temperature, maxSteps, autoDetectRelations = false, hasVariables, signal }: FixAgentOptions,
): AsyncGenerator<AiAgentEvent<never>, Map<string, QueryItemQuery>> {
  const catalog = filterCatalogSchemas(await getCatalog({ connections: scope, signal }), scope, schemas);
  assertScopeIntrospectable(catalog, scope);
  const onDemandCatalog = new OnDemandCatalog(catalog, scope, { autoDetectRelations });
  const forced = fixConnection(failing, resolveForcedConnection(catalog, scope));
  const resolveConnectionName = await connectionNameResolver(catalog);

  const failingContext = failing.map((f) => `${f.title} ${f.query.sql} ${f.error} ${f.requiredColumns?.join(" ") ?? ""}`).join(" ");

  const skeleton = buildSkeleton({
    catalog,
    scope,
    question: failingContext,
    resolveConnectionName,
  });

  const tools = {
    ...createExplorationTools(onDemandCatalog, scope, autoDetectRelations, skeletonCovers({ skeleton, catalog })),
    [FINAL_TOOL_NAME]: tool({
      description: "Submit corrected target/connections/sql/dialect for every id listed below.",
      inputSchema: guidedToolInput(fixesSchema),
    }),
  };

  const initialDBML = skeleton.text;
  if (initialDBML) {
    yield { type: "dbml", dbml: initialDBML };
  }

  const tableCount = countScopeTables(catalog, scope);

  yield {
    type: "tool_result",
    id: "initial_schema_context",
    name: "initial_schema_feed",
    summary: `Fed ${skeletonDetail(skeleton)} DBML schema (${tableCount} tables across ${scope.join(", ")}) to LLM`,
    output: {
      scope,
      schemas: schemas ?? "all",
      skeletonDetail: skeletonDetail(skeleton),
    },
    dbml: initialDBML || undefined,
  };

  yield { type: "phase", phase: "exploring" };

  const effectiveMaxSteps = maxSteps ?? LLM_PANEL_FIX_MAX_STEPS;

  const [resultPromise, progress] = generateText({
    model: getAiModel(),
    abortSignal: signal,
    temperature,
    system: fixAgentSystemMessages({
      skeleton,
      forced,
      autoDetectRelations,
      maxSteps: effectiveMaxSteps,
      hasVariables,
    }),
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
    stopWhen: [hasToolCall(FINAL_TOOL_NAME), stepCountIs(effectiveMaxSteps)],
    prepareStep: prepareBudgetedStep(FINAL_TOOL_NAME, effectiveMaxSteps),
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
      yield {
        type: "tool_result",
        id: res.toolCallId,
        name: res.toolName,
        summary: explorationToolSummary(res.toolName, res.output),
        output: res.output,
        dbml: toolDBMLOutput(res.toolName, res.output),
      };
    }
  }

  const result = await resultPromise;
  logAiUsage(
    { tool: FINAL_TOOL_NAME, steps: result.steps.length, skeleton: skeletonDetail(skeleton) },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      cacheReadTokens: result.usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: result.usage.inputTokenDetails?.cacheWriteTokens,
    },
  );

  const call = result.toolCalls.find((c) => c.toolName === FINAL_TOOL_NAME);
  const fixes = new Map<string, QueryItemQuery>();
  if (!call) return fixes;
  const { fixes: proposed } = toolInputObject(call.input, "fix list");
  for (const entry of fixEntriesSchema.parse(proposed)) {
    const item = fixedItem(failing, entry);
    if (!item || !entry.sql) continue;
    const draft = { ...item.query, ...entry };
    if (forced) {
      draft.target = forced.target;
      draft.dialect = forced.dialect;
      draft.connections = [forced.name];
    }
    const parsed = runnableQuerySchema.safeParse(draft);
    if (!parsed.success) continue;
    const { sql, target, dialect, connections } = parsed.data;
    const candidate = { sql, target, dialect, connections };
    try {
      await canonicalizeAndValidateScope(candidate, onDemandCatalog);
    } catch (e) {
      logAiError(e);
      continue;
    }
    fixes.set(item.id, candidate);
  }
  return fixes;
}
