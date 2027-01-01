import { tool, hasToolCall, jsonSchema, stepCountIs, zodSchema, type ModelMessage, type Schema, type ToolSet } from "ai";
import { z } from "zod";
import type { AiAgentEvent, Catalog, PlanExecution, QueryDialect, QueryRequest, QueryTarget } from "@/lib/types";
import type { Actor } from "@/lib/auth/actor";
import { errorMessage } from "@/lib/errors";
import { isDatabaseUnavailable } from "./dashboard/verification";
import { dialectForEngines, targetForEngines } from "@/lib/query-target";
import { getCatalog } from "@/lib/introspect/catalog";
import { catalogIndex } from "@/lib/introspect/catalog-index";
import { logAiUsage, logAiCall } from "@/lib/logger";
import { getAiModel } from "./provider";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "./tools";
import { buildSkeleton, skeletonCovers, skeletonDetail, type Skeleton } from "./skeleton";
import { assertScopeIntrospectable, filterCatalogSchemas, connectionNameResolver } from "./catalog-text";
import { CACHE_CONTROL, healErrorMessage, systemMessages, todayQuestion } from "./prompts";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { generateText } from "./generate-text";
import { explainGuardedQuery, runGuardedQuery } from "@/lib/execute";
import { explainEmptySqlResult, literalComparisons } from "./sql-empty-result";
import { savedQueryExamples } from "./saved-examples";
import { lines } from "@/lib/str";
import { getConnection } from "@/lib/metadata/store";
import { explainEmptyMongoResult } from "@/app/api/database/mongo/shell";

import { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { mongoScopeConnection } from "./mongo";
import { LLM_MAX_SCOPE_CONNECTIONS, LLM_MAX_QUERY_RETRIES } from "@/config";

export interface FinalTool<TPlan> {
  name: string;
  description: string;
  schema: z.ZodType<TPlan>;
}

export interface BasePlan {
  target: QueryTarget;
  dialect: QueryDialect;
  connections: string[];
  sql: string;
}

interface PlanningResult<TPlan> {
  plan: TPlan;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
  execution: PlanExecution | undefined;
}

interface PlanExtras {
  explanation?: string;
  tablesUsed?: string[];
  filtersApplied?: string[];
  assumptions?: string[];
}

export interface ForcedConnection {
  name: string;
  target: QueryTarget;
  dialect: QueryDialect;
}

function unwrapToolInput(input: unknown): unknown {
  let value = input;
  for (let i = 0; i < 3 && typeof value === "string"; i++) {
    try {
      value = JSON.parse(value);
    } catch {
      break;
    }
  }
  return value;
}

export function toolInput<T extends z.ZodType>(schema: T) {
  return z.preprocess(unwrapToolInput, schema);
}

const toolInputRecord = toolInput(z.record(z.string(), z.unknown()));

export function toolInputObject(input: unknown, label: string): Record<string, unknown> {
  const parsed = toolInputRecord.safeParse(input);
  if (!parsed.success) throw new Error(`AI returned an unreadable ${label} — try again.`);
  return parsed.data;
}

export function guidedToolInput(schema: z.ZodType): Schema<Record<string, unknown>> {
  return jsonSchema(() => zodSchema(schema).jsonSchema, {
    validate(value) {
      const parsed = toolInputRecord.safeParse(value);
      return parsed.success
        ? { success: true, value: parsed.data }
        : { success: false, error: new Error("Tool input must be a JSON object.") };
    },
  });
}

export function resolveForcedConnection(catalog: Catalog, scope?: string[]): ForcedConnection | null {
  const mongo = mongoScopeConnection(catalog, scope);
  if (mongo) return { name: mongo.connectionName, target: "single", dialect: "mongo" };
  if (!scope || scope.length !== 1) return null;
  const [only] = scope;
  const conn = only ? catalogIndex(catalog).byName.get(only) : undefined;
  if (!conn || conn.error) return null;
  const target = targetForEngines([conn.engine]);
  return { name: conn.connectionName, target, dialect: dialectForEngines(target, [conn.engine]) };
}

interface RunPlanningAgentOptions<TPlan> {
  question: string;
  scope: string[];
  buildExtraRules(forced: ForcedConnection | null): string;
  finalTool: FinalTool<TPlan>;
  signal: AbortSignal;
  actor: Actor | undefined;
  initialMessages: ModelMessage[] | undefined;
  autoDetectRelations: boolean;
  schemas: string[] | undefined;
  maxExplorationSteps: number;
  temperature: number | undefined;
  prepareSQL?: PrepareSQL;
  keepResult?: boolean;
}

export function withCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((m, i) => {
    const { anthropic: _dropped, ...rest } = m.providerOptions ?? {};
    const providerOptions = i === messages.length - 1 ? { ...rest, anthropic: { cacheControl: CACHE_CONTROL } } : rest;
    return { ...m, providerOptions } as ModelMessage;
  });
}

export function countScopeTables(catalog: Catalog, scope: string[]): number {
  return catalog.connections
    .filter((c) => scope.includes(c.connectionName) || scope.includes(c.connectionId))
    .reduce((acc, c) => acc + (c.schemas?.reduce((sAcc, s) => sAcc + (s.tables?.length ?? 0), 0) ?? 0), 0);
}

export function toolDBMLOutput(toolName: string, output: unknown): string | undefined {
  return (toolName === "describe_table" || toolName === "get_relations") && typeof output === "string" ? output : undefined;
}

export interface PrepareCachedStepArgs {
  messages: ModelMessage[];
}

export interface PrepareCachedStepResult {
  messages?: ModelMessage[];
}

export function prepareCachedStep({ messages }: PrepareCachedStepArgs): PrepareCachedStepResult {
  return messages.length ? { messages: withCacheBreakpoint(messages) } : {};
}

export interface BudgetedStepArgs extends PrepareCachedStepArgs {
  stepNumber: number;
}

export interface BudgetedStepResult<NAME extends string> extends PrepareCachedStepResult {
  toolChoice?: { type: "tool"; toolName: NAME };
  activeTools?: NAME[];
}

export function prepareBudgetedStep<NAME extends string>(finalToolName: NAME, maxSteps: number) {
  return function prepareStep({ messages, stepNumber }: BudgetedStepArgs): BudgetedStepResult<NAME> {
    const cached = prepareCachedStep({ messages });
    if (stepNumber < maxSteps - 1) return cached;
    return { ...cached, toolChoice: { type: "tool", toolName: finalToolName }, activeTools: [finalToolName] };
  };
}

interface ValidationResult {
  ok: boolean;
  error?: string;
  execution?: PlanExecution;
}

function validationSummary({ execution }: ValidationResult): string {
  if (execution?.failure === undefined) return "Query passed database validation check";
  return `Couldn't check the query: ${errorMessage(execution.failure)}`;
}

export type PrepareSQL = (sql: string, dialect: QueryDialect) => string;

interface SpeculativelyValidateOptions {
  signal: AbortSignal;
  actor: Actor | undefined;
  catalog: Catalog;
  prepareSQL: PrepareSQL | undefined;
  keepResult: boolean;
}

interface EmptyResultHintsOptions {
  catalog: Catalog;
  signal: AbortSignal;
}

async function emptyResultHints(plan: BasePlan, sql: string, { catalog, signal }: EmptyResultHintsOptions): Promise<string[]> {
  const [connection] = plan.connections;
  if (!connection || plan.target !== "single") return [];
  const conn = await getConnection(connection);
  if (!conn) return [];
  if (plan.dialect === "mongo") return explainEmptyMongoResult(conn, sql, signal);
  const connCatalog = catalog.connections.find((c) => c.connectionName === conn.name);
  if (!connCatalog) return [];
  return explainEmptySqlResult(conn, connCatalog, sql, signal);
}

async function speculativelyValidate(
  plan: BasePlan,
  { signal, actor, catalog, prepareSQL, keepResult }: SpeculativelyValidateOptions,
): Promise<ValidationResult> {
  try {
    const trimmed = plan.sql.trim().replace(/;+$/, "");
    const rawSql = prepareSQL ? prepareSQL(trimmed, plan.dialect) : trimmed;
    const filledByVariables = rawSql !== trimmed;
    const request: QueryRequest = { target: plan.target, connections: plan.connections, sql: rawSql, dialect: plan.dialect };
    if (!keepResult) request.maxRows = 1;
    const explained = await explainGuardedQuery(request, { signal });
    if (explained && (filledByVariables || literalComparisons(rawSql).length === 0)) return { ok: true };

    const result = await runGuardedQuery(request, { signal, ...(actor !== undefined && { actor }) });
    if (filledByVariables) return { ok: true };
    const passed: ValidationResult = { ok: true };
    if (keepResult) passed.execution = { result };
    const [first] = result.rows;
    const allZero = !!first && Object.values(first).every((v) => v === null || Number(v) === 0);
    const empty = result.rowCount === 0 || (result.rowCount === 1 && allZero);
    if (!empty) return passed;
    const hints = await emptyResultHints(plan, rawSql, { catalog, signal }).catch((): string[] => []);
    if (hints.length === 0) return passed;
    const noun = plan.dialect === "mongo" ? "documents" : "rows";
    return { ok: false, error: [`The query ran but matched no ${noun}.`, ...hints].join(" ") };
  } catch (e) {
    if (signal.aborted) throw e;
    if (isDatabaseUnavailable(e)) return { ok: true, execution: { failure: e } };
    return { ok: false, error: errorMessage(e) };
  }
}

export async function canonicalizeAndValidateScope(plan: BasePlan, onDemandCatalog: OnDemandCatalog): Promise<void> {
  const nameToCanonical = new Map<string, string>();
  for (const c of onDemandCatalog.catalog.connections) {
    nameToCanonical.set(c.connectionId, c.connectionName);
    nameToCanonical.set(c.connectionName, c.connectionName);
  }
  plan.connections = plan.connections.map((c) => nameToCanonical.get(c) ?? c);

  const validConnections = new Set(await onDemandCatalog.allInScopeConnections());
  for (const conn of plan.connections) {
    if (!validConnections.has(conn)) {
      throw new Error(`Connection "${conn}" is not in scope for this query.`);
    }
  }
  if (plan.connections.length > LLM_MAX_SCOPE_CONNECTIONS) {
    throw new Error(`Query exceeded maximum of ${LLM_MAX_SCOPE_CONNECTIONS} connections.`);
  }
}

export interface HealPlanOptions<TPlan> {
  plan: TPlan;
  responseMessages: ModelMessage[];
  finalToolCallId: string;
  messages: ModelMessage[];
  finalTool: FinalTool<TPlan>;
  tools: ToolSet;
  skeleton: Skeleton;
  rules: string;
  today: string;
  signal: AbortSignal;
  actor: Actor | undefined;
  forcedConnection: ForcedConnection | null;
  onDemandCatalog: OnDemandCatalog;
  prepareSQL?: PrepareSQL | undefined;
  keepResult?: boolean;
}

export async function* healPlan<TPlan extends BasePlan>(
  opts: HealPlanOptions<TPlan>,
): AsyncGenerator<AiAgentEvent<TPlan>, PlanningResult<TPlan>> {
  let plan = opts.plan;
  let responseMessages = opts.responseMessages;
  let finalToolCallId = opts.finalToolCallId;
  const {
    messages,
    finalTool,
    tools,
    skeleton,
    rules: extraSystemRules,
    today,
    signal,
    actor,
    forcedConnection,
    onDemandCatalog,
    prepareSQL,
    keepResult = false,
  } = opts;
  let execution: PlanExecution | undefined;

  const maxRetries = Math.min(LLM_MAX_QUERY_RETRIES, 2);
  for (let retry = 0; retry <= maxRetries; retry++) {
    await canonicalizeAndValidateScope(plan, onDemandCatalog);

    const validation = await speculativelyValidate(plan, {
      signal,
      actor,
      catalog: onDemandCatalog.catalog,
      prepareSQL,
      keepResult,
    });
    if (validation.ok) {
      execution = validation.execution;
      yield {
        type: "tool_result",
        id: `validation_pass_${retry}`,
        name: "speculative_validation",
        summary: validationSummary(validation),
        output: { valid: execution?.failure === undefined },
      };
      break;
    }

    if (retry === maxRetries) {
      yield {
        type: "tool_result",
        id: "validation_exhausted",
        name: "speculative_validation",
        summary: `Database error detected: ${validation.error} — retry budget exhausted, proceeding with best-effort query`,
        output: { valid: false, error: validation.error },
      };
      break;
    }

    yield {
      type: "tool_result",
      id: `healing_${retry}`,
      name: "auto_healing",
      summary: `Database error detected: ${validation.error} — self-correcting...`,
      output: { error: validation.error, failedSql: plan.sql },
    };

    const repairMessages: ModelMessage[] = [
      ...messages,
      ...responseMessages,
      {
        role: "tool" as const,
        content: [
          {
            type: "tool-result" as const,
            toolCallId: finalToolCallId,
            toolName: finalTool.name,
            output: {
              type: "json",
              value: { success: false, error: validation.error },
            },
          },
        ],
      },
      {
        role: "user" as const,
        content: healErrorMessage(validation.error, finalTool.name),
      },
    ];

    const [healPromise, healProgress] = generateText({
      model: getAiModel(),
      abortSignal: signal,
      system: systemMessages({
        skeleton,
        rules: extraSystemRules,
        finalToolName: finalTool.name,
        maxExplorationSteps: 3,
        today,
        followUp: true,
        forced: forcedConnection,
      }),
      messages: repairMessages,
      tools,
      temperature: 0,
      stopWhen: [hasToolCall(finalTool.name), stepCountIs(3)],
      prepareStep: prepareBudgetedStep(finalTool.name, 3),
    });

    for await (const s of healProgress) {
      for (const call of s.toolCalls) {
        if (call.toolName === finalTool.name) continue;
        yield {
          type: "tool_call",
          id: call.toolCallId,
          name: call.toolName,
          label: await explorationToolLabel(call.toolName, call.input),
          input: call.input,
        };
      }
      for (const res of s.toolResults) {
        if (res.toolName === finalTool.name) continue;
        yield {
          type: "tool_result",
          id: res.toolCallId,
          name: res.toolName,
          summary: explorationToolSummary(res.toolName, res.output),
          output: res.output,
        };
      }
    }

    const healResult = await healPromise;
    const healCall = healResult.toolCalls.find((c) => c.toolName === finalTool.name);
    if (!healCall) break;

    const rawHealInput = toolInputObject(healCall.input, `${finalTool.name} payload`);
    if (forcedConnection) {
      rawHealInput.target = forcedConnection.target;
      rawHealInput.dialect = forcedConnection.dialect;
      rawHealInput.connections = [forcedConnection.name];
    }
    plan = finalTool.schema.parse(rawHealInput);
    responseMessages = healResult.responseMessages;
    finalToolCallId = healCall.toolCallId;
  }

  return { plan, responseMessages, finalToolCallId, execution };
}

export async function* runPlanningAgent<TPlan extends BasePlan>(
  opts: RunPlanningAgentOptions<TPlan>,
): AsyncGenerator<AiAgentEvent<TPlan>, PlanningResult<TPlan>> {
  const {
    question,
    scope: rawScope,
    autoDetectRelations = false,
    buildExtraRules,
    finalTool,
    signal,
    actor,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
    prepareSQL,
    keepResult = false,
  } = opts;
  const catalog = filterCatalogSchemas(await getCatalog({ connections: rawScope, signal }), rawScope, schemas);
  assertScopeIntrospectable(catalog, rawScope);
  const onDemandCatalog = new OnDemandCatalog(catalog, rawScope, { autoDetectRelations });
  const today = todayInZone(await requestTimezone());

  const historyTexts = (initialMessages ?? [])
    .filter((m) => m.role === "user")
    .map((m) => (typeof m.content === "string" ? m.content : ""))
    .filter(Boolean);
  const combinedQuestionContext = [...historyTexts, question].join(" ");

  const resolveConnectionName = await connectionNameResolver(catalog);
  const skeleton = buildSkeleton({ catalog, scope: rawScope, question: combinedQuestionContext, resolveConnectionName });
  const forcedConnection = resolveForcedConnection(catalog, rawScope);
  const extraSystemRules = buildExtraRules(forcedConnection);
  const examples = await savedQueryExamples(actor, rawScope, combinedQuestionContext).catch(() => "");

  const messages = initialMessages ?? [{ role: "user" as const, content: todayQuestion(today, question) }];

  const tools = {
    ...createExplorationTools(onDemandCatalog, rawScope, autoDetectRelations, skeletonCovers({ skeleton, catalog })),
    [finalTool.name]: tool({
      description: finalTool.description,
      inputSchema: guidedToolInput(finalTool.schema),
    }),
  };

  const initialDBML = skeleton.text;
  if (initialDBML) {
    yield { type: "dbml", dbml: initialDBML };
  }

  const tableCount = countScopeTables(catalog, rawScope);

  yield {
    type: "tool_result",
    id: "initial_schema_context",
    name: "initial_schema_feed",
    summary: `Fed ${skeletonDetail(skeleton)} DBML schema (${tableCount} tables across ${rawScope.join(", ")}) to LLM`,
    output: {
      question,
      scope: rawScope,
      schemas: schemas ?? "all",
      skeletonDetail: skeletonDetail(skeleton),
      skeletonText: lines.dual(skeleton.tableIndex, skeleton.text),
      systemRules: extraSystemRules,
      savedExamples: examples || undefined,
      today,
    },
    dbml: initialDBML || undefined,
  };

  yield { type: "phase", phase: "exploring" };

  const [resultPromise, progress] = generateText({
    model: getAiModel(),
    abortSignal: signal,
    system: systemMessages({
      skeleton,
      rules: extraSystemRules,
      finalToolName: finalTool.name,
      maxExplorationSteps,
      today,
      followUp: !!initialMessages,
      forced: forcedConnection,
      examples,
    }),
    messages,
    tools,
    temperature,
    stopWhen: [hasToolCall(finalTool.name), stepCountIs(maxExplorationSteps)],
    prepareStep: prepareBudgetedStep(finalTool.name, maxExplorationSteps),
  });

  for await (const s of progress) {
    logAiCall({ tool: finalTool.name, step: s.stepNumber }, s.request.messages, s.response.messages);
    for (const call of s.toolCalls) {
      if (call.toolName === finalTool.name) continue;
      yield {
        type: "tool_call",
        id: call.toolCallId,
        name: call.toolName,
        label: await explorationToolLabel(call.toolName, call.input),
        input: call.input,
      };
    }
    for (const res of s.toolResults) {
      if (res.toolName === finalTool.name) continue;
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
    { tool: finalTool.name, steps: result.steps.length, skeleton: skeletonDetail(skeleton) },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      cacheReadTokens: result.usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: result.usage.inputTokenDetails?.cacheWriteTokens,
    },
  );

  const finalCall = result.toolCalls.find((c) => c.toolName === finalTool.name);
  if (!finalCall) {
    throw new Error(`AI couldn't settle on a query after ${maxExplorationSteps} exploration steps — try a more specific question.`);
  }
  yield { type: "phase", phase: "planning" };
  const rawInput = toolInputObject(finalCall.input, `${finalTool.name} payload`);
  if (forcedConnection) {
    rawInput.target = forcedConnection.target;
    rawInput.dialect = forcedConnection.dialect;
    rawInput.connections = [forcedConnection.name];
  }
  const initialPlan = finalTool.schema.parse(rawInput);

  const { plan, responseMessages, finalToolCallId, execution } = yield* healPlan({
    plan: initialPlan,
    responseMessages: result.responseMessages,
    finalToolCallId: finalCall.toolCallId,
    messages,
    finalTool,
    tools,
    skeleton,
    rules: extraSystemRules,
    today,
    signal,
    actor,
    forcedConnection,
    onDemandCatalog,
    prepareSQL,
    keepResult,
  });

  await canonicalizeAndValidateScope(plan, onDemandCatalog);

  const planExtras = plan as PlanExtras;
  yield {
    type: "tool_result",
    id: finalToolCallId,
    name: "final_query_plan",
    summary: `Generated ${plan.dialect} query (${plan.target})`,
    output: {
      sql: plan.sql,
      explanation: "explanation" in plan ? planExtras.explanation : undefined,
      tablesUsed: "tablesUsed" in plan ? planExtras.tablesUsed : undefined,
      filtersApplied: "filtersApplied" in plan ? planExtras.filtersApplied : undefined,
      assumptions: "assumptions" in plan ? planExtras.assumptions : undefined,
      dialect: plan.dialect,
      target: plan.target,
      connections: plan.connections,
    },
  };

  yield { type: "plan", plan };
  return {
    plan,
    responseMessages,
    finalToolCallId,
    execution,
  };
}
