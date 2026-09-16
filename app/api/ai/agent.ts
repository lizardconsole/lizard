import { tool, hasToolCall, stepCountIs, type ModelMessage } from "ai";
import { z } from "zod";
import type { AiAgentEvent, Catalog, QueryTarget, SqlDialect } from "@/lib/types";
import { dialectForEngines, targetForEngines } from "@/lib/query-target";
import { getCatalog } from "@/lib/introspect/catalog";
import { catalogIndex } from "@/lib/introspect/catalog-index";
import { logAiUsage, logAiCall } from "@/lib/logger";
import { AI_PROMPT_CACHE_TTL } from "@/config";
import { getAiModel } from "./provider";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "./tools";
import { buildSkeleton } from "./skeleton";
import { assertScopeIntrospectable, filterCatalogSchemas } from "./catalog-text";
import { systemPrompt } from "./prompts/system";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { generateText } from "./generate-text";

import { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";

interface FinalTool<TPlan> {
  name: string;
  description: string;
  schema: z.ZodType<TPlan>;
}

export interface ForcedConnection {
  name: string;
  target: QueryTarget;
  dialect: SqlDialect;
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

export function resolveForcedConnection(catalog: Catalog, scope?: string[]): ForcedConnection | null {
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
  buildExtraRules: (forced: ForcedConnection | null) => string;
  finalTool: FinalTool<TPlan>;
  signal: AbortSignal;
  initialMessages: ModelMessage[] | undefined;
  autoDetectRelations: boolean;
  expandScope: boolean;
  schemas: string[] | undefined;
  maxExplorationSteps: number;
  temperature: number | undefined;
}

export const CACHE_CONTROL = { type: "ephemeral", ttl: AI_PROMPT_CACHE_TTL } as const;

export function withCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((m, i) => {
    const { anthropic: _dropped, ...rest } = m.providerOptions ?? {};
    const providerOptions = i === messages.length - 1 ? { ...rest, anthropic: { cacheControl: CACHE_CONTROL } } : rest;
    return { ...m, providerOptions } as ModelMessage;
  });
}

export async function* runPlanningAgent<
  TPlan extends { target: QueryTarget; dialect: SqlDialect; connections: string[]; sql: string },
>(
  opts: RunPlanningAgentOptions<TPlan>,
): AsyncGenerator<AiAgentEvent<TPlan>, { plan: TPlan; responseMessages: ModelMessage[]; finalToolCallId: string }> {
  const {
    question,
    scope: rawScope,
    autoDetectRelations = false,
    expandScope = false,
    buildExtraRules,
    finalTool,
    signal,
    initialMessages,
    schemas,
    maxExplorationSteps,
    temperature,
  } = opts;
  const catalog = filterCatalogSchemas(await getCatalog({ scope: rawScope }), rawScope, schemas);
  assertScopeIntrospectable(catalog, rawScope);
  const onDemandCatalog = new OnDemandCatalog(catalog, rawScope, { expandScope, autoDetectRelations });
  const skeleton = buildSkeleton(catalog, rawScope);
  const forcedConnection = resolveForcedConnection(catalog, rawScope);
  const extraSystemRules = buildExtraRules(expandScope ? null : forcedConnection);
  const today = todayInZone(await requestTimezone());

  const messages = initialMessages ?? [{ role: "user" as const, content: `Today: ${today}\n\n${question}` }];

  const tools = {
    ...createExplorationTools(onDemandCatalog, rawScope, autoDetectRelations),
    [finalTool.name]: tool({
      description: finalTool.description,
      inputSchema: finalTool.schema,
    }),
  };

  yield { type: "phase", phase: "exploring" };

  const [resultPromise, progress] = generateText({
    model: getAiModel(),
    abortSignal: signal,
    system: [
      {
        role: "system",
        content: systemPrompt(skeleton, extraSystemRules, finalTool.name, maxExplorationSteps),
        providerOptions: {
          anthropic: { cacheControl: CACHE_CONTROL },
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
    temperature,
    stopWhen: [hasToolCall(finalTool.name), stepCountIs(maxExplorationSteps)],
    prepareStep: ({ messages }) => (messages.length ? { messages: withCacheBreakpoint(messages) } : {}),
  });

  for await (const s of progress) {
    logAiCall({ tool: finalTool.name, step: s.stepNumber }, s.request.messages, s.response.messages);
    for (const call of s.toolCalls) {
      if (call.toolName === finalTool.name) continue;
      yield {
        type: "tool_call",
        id: call.toolCallId,
        name: call.toolName,
        label: explorationToolLabel(call.toolName, call.input),
      };
    }
    for (const res of s.toolResults) {
      if (res.toolName === finalTool.name) continue;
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
    { tool: finalTool.name, steps: result.steps.length, skeleton: skeleton.detail },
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
    throw new Error(
      `AI couldn't settle on a query after ${maxExplorationSteps} exploration steps — try a more specific question.`,
    );
  }
  yield { type: "phase", phase: "planning" };
  const rawInput = toolInputObject(finalCall.input, `${finalTool.name} payload`);
  if (forcedConnection && onDemandCatalog.dynamicConnections.size === 0) {
    rawInput.target = forcedConnection.target;
    rawInput.dialect = forcedConnection.dialect;
    rawInput.connections = [forcedConnection.name];
  }
  const plan = finalTool.schema.parse(rawInput);
  if (forcedConnection && onDemandCatalog.dynamicConnections.size === 0) {
    if (
      forcedConnection.target === "single" &&
      plan.sql.toLowerCase().includes(`${forcedConnection.name.toLowerCase()}.`)
    ) {
      throw new Error(
        `AI generated federated-style table qualification ("${forcedConnection.name}.schema.table") for a single-connection query — try rephrasing the question.`,
      );
    }
  }

  const nameToCanonical = new Map<string, string>();
  for (const c of onDemandCatalog.catalog.connections) {
    nameToCanonical.set(c.connectionId, c.connectionName);
    nameToCanonical.set(c.connectionName, c.connectionName);
    nameToCanonical.set(c.connectionName.toLowerCase(), c.connectionName);
  }
  plan.connections = plan.connections.map((c) => nameToCanonical.get(c) ?? nameToCanonical.get(c.toLowerCase()) ?? c);

  const validConnections = new Set(onDemandCatalog.allInScopeConnections);
  for (const conn of plan.connections) {
    if (!validConnections.has(conn)) {
      throw new Error(`Connection "${conn}" is not in scope for this query.`);
    }
  }
  if (plan.connections.length > AI_MAX_SCOPE_CONNECTIONS) {
    throw new Error(`Query exceeded maximum of ${AI_MAX_SCOPE_CONNECTIONS} connections.`);
  }
  if (!expandScope && plan.connections.some((c) => !rawScope.includes(c))) {
    throw new Error(`Connection outside selected scope included when expand scope is disabled.`);
  }

  yield { type: "plan", plan };
  return {
    plan,
    responseMessages: result.responseMessages,
    finalToolCallId: finalCall.toolCallId,
  };
}
