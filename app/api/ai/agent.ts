import assert from "node:assert";
import { generateText, tool, hasToolCall, stepCountIs, type ModelMessage } from "ai";
import type { z } from "zod";
import type { AiAgentEvent, Catalog, QueryTarget, SqlDialect } from "@/lib/types";
import { getCatalog } from "@/lib/introspect/catalog";
import { catalogIndex } from "@/lib/introspect/catalog-index";
import { Channel } from "@/lib/channel";
import { logAiUsage, logAiCall } from "@/lib/logger";
import { AI_MAX_EXPLORATION_STEPS, AI_PROMPT_CACHE_TTL } from "@/config";
import { getAiModel } from "./provider";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "./tools";
import { createValidatePanelTool } from "./tools/validate-panel";
import { buildSkeleton } from "./skeleton";
import { filterCatalogSchemas } from "./catalog-text";
import { systemPrompt } from "./prompts/system";
import { requestTimezone, todayInZone } from "@/lib/timezone";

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

function resolveForcedConnection(catalog: Catalog, scope?: string[]): ForcedConnection | null {
  if (!scope || scope.length !== 1) return null;
  const conn = catalogIndex(catalog).byName.get(scope[0]);
  if (!conn || conn.error) return null;
  if (conn.engine === "mongo") return { name: conn.connectionName, target: "federated", dialect: "duckdb" };
  return { name: conn.connectionName, target: "single", dialect: conn.engine };
}

interface RunPlanningAgentOptions<TPlan> {
  question: string;
  // Required and non-empty, all the way up from the route body — see
  // getCatalog. There is no "ask across every connection" mode: at a
  // database per microservice the schema of a thousand services neither
  // fits a prompt nor is worth introspecting to answer one question.
  scope: string[];
  // Rules text depends on whether the UI scope already pins the answer to
  // one connection — called once resolveForcedConnection's result is known,
  // so the caller (index.ts) can drop the whole target-decision explanation
  // when there's nothing left to decide.
  buildExtraRules: (forced: ForcedConnection | null) => string;
  finalTool: FinalTool<TPlan>;
  // Aborting stops the tool loop's LLM calls immediately (generateText's own
  // abortSignal support) — the caller wires this to the client's Stop button
  // via the HTTP request's own AbortSignal, so cost stops accruing the
  // moment they ask it to, not just when the client stops listening.
  signal: AbortSignal;
  initialMessages?: ModelMessage[];
  autoDetectRelations?: boolean;
  // Narrows the catalog to just these schema names, within whatever
  // connection(s) `scope` already named — see filterCatalogSchemas
  // (./catalog-text.ts). The UI only ever sends this for a single postgres
  // connection (the only engine with a real multi-schema namespace), but
  // this stays engine-agnostic.
  schemas?: string[];
  // Dashboard-plan only — audits validate_panel's real query executions
  // (see runDashboardPlanningAgent, tools/validate-panel.ts). Unused by
  // runPlanningAgent, which never executes anything itself.
  actor?: string;
  // Dashboard-plan only, and for the same reason runPlanningAgent enforces a
  // forced single-connection scope on the model's raw output before parsing
  // (see its own inline rewrite below): a dashboard plan's target/dialect/
  // connections live per-panel inside an array, a shape
  // runDashboardPlanningAgent has no type knowledge of (its TPlan is
  // unconstrained, unlike runPlanningAgent's) — so the caller (planDashboard)
  // supplies this to do that rewrite itself, on the same raw pre-parse input.
  rewriteRawInput?: (raw: Record<string, unknown>, forced: ForcedConnection | null) => void;
  // Overrides AI_MAX_EXPLORATION_STEPS — planDashboard's own dashboard-sized
  // budget (AI_DASHBOARD_MAX_EXPLORATION_STEPS), since a multi-panel plan
  // legitimately needs proportionally more steps than one query does.
  maxSteps?: number;
}

const CACHE_CONTROL = { type: "ephemeral", ttl: AI_PROMPT_CACHE_TTL } as const;

// Anthropic caches the request prefix up to a breakpoint, so marking the
// last message before each step means step N+1 reads back everything step N
// sent — system prompt, schema skeleton, and every tool call/result so far —
// instead of reprocessing it. That is the part of a tool loop that grows
// fastest, and reprocessing it is latency, not just cost.
//
// Prior markers are stripped first, deliberately: prepareStep's returned
// messages carry forward into later steps, so leaving them in place would
// accumulate one breakpoint per step and blow past Anthropic's limit of
// four. Exactly two are ever live — the system prompt's, and this one.
// A no-op on other providers, which ignore unknown providerOptions.
function withCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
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
  const { question, scope, autoDetectRelations, buildExtraRules, finalTool, signal, initialMessages, schemas } = opts;
  const maxSteps = opts.maxSteps ?? AI_MAX_EXPLORATION_STEPS;
  const catalog = filterCatalogSchemas(await getCatalog({ scope }), scope, schemas);
  const skeleton = buildSkeleton(catalog, scope);
  const forcedConnection = resolveForcedConnection(catalog, scope);
  const extraSystemRules = buildExtraRules(forcedConnection);
  const today = todayInZone(await requestTimezone());

  // Use initialMessages if provided — either a same-turn retry after a query
  // failure, or a genuine prior conversation the client round-tripped (see
  // app/api/ai/query/route.ts's `conversation` field) — otherwise default to
  // a single user message.
  // today in the user message keeps the system prompt stable for caching.
  const messages = initialMessages ?? [{ role: "user" as const, content: `Today: ${today}\n\n${question}` }];

  const tools = {
    ...createExplorationTools(catalog, scope, autoDetectRelations),
    [finalTool.name]: tool({
      description: finalTool.description,
      inputSchema: finalTool.schema,
    }),
  };

  // Bridges generateText's synchronous onStepFinish callback into this
  // generator, so progress reaches the client as the loop runs rather than
  // being buffered until it finishes. See lib/channel.ts.
  const channel = new Channel<AiAgentEvent<TPlan>>();
  channel.push({ type: "phase", phase: "exploring" });

  const genPromise = generateText({
    model: getAiModel(),
    abortSignal: signal,
    // The system prompt (skeleton + rules) is identical on every step of
    // this loop, and identical across questions asked against the same
    // scope — mark it as an Anthropic cache breakpoint so it's processed at
    // full price once rather than on every step of every question. A no-op,
    // safely ignored, on providers other than Anthropic.
    system: [
      {
        role: "system",
        content: systemPrompt(skeleton, extraSystemRules, finalTool.name),
        providerOptions: {
          anthropic: { cacheControl: CACHE_CONTROL },
          google: { thinking: { type: "disabled" } },
        },
      },
      // Not part of the cached block above (it varies per request, unlike
      // the skeleton/rules, which are identical across every question asked
      // against the same scope): without this, nothing tells the model
      // `messages` might hold an earlier turn at all, so "and total orders"
      // right after "how many customers per country?" got planned as if it
      // were the very first thing anyone had asked — a fresh, unrelated
      // count, not a follow-up sharing the prior question's scope.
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
    stopWhen: [hasToolCall(finalTool.name), stepCountIs(maxSteps)],
    prepareStep: ({ messages }) => (messages.length ? { messages: withCacheBreakpoint(messages) } : {}),
    onStepFinish: (step) => {
      logAiCall({ tool: finalTool.name, step: step.stepNumber }, step.request.messages, step.response.messages);
      for (const call of step.toolCalls) {
        if (call.toolName === finalTool.name) continue;
        channel.push({
          type: "tool_call",
          id: call.toolCallId,
          name: call.toolName,
          label: explorationToolLabel(call.toolName, call.input),
        });
      }
      for (const res of step.toolResults) {
        if (res.toolName === finalTool.name) continue;
        channel.push({
          type: "tool_result",
          id: res.toolCallId,
          name: res.toolName,
          summary: explorationToolSummary(res.toolName, res.output),
        });
      }
    },
  }).finally(() => channel.end());
  // Nothing awaits genPromise until the channel drains, so a rejection in
  // between would surface as an unhandled rejection (which crashes the
  // process under Node's default policy) before the `await` below could
  // catch it. This keeps it "handled"; the real handling is still below.
  genPromise.catch(() => {});

  for await (const event of channel) {
    yield event;
  }

  const result = await genPromise;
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
      `AI couldn't settle on a query after ${maxSteps} exploration steps — try a more specific question.`,
    );
  }
  yield { type: "phase", phase: "planning" };
  // Belt and suspenders: when the UI scope already pins this to one
  // connection, don't trust the model to have gotten target/dialect right
  // even though the prompt told it there was nothing to decide — enforce it
  // on the *raw* input, before schema validation. Overriding only the
  // already-parsed `plan` (as this used to) is too late for a mongo-scoped
  // question: the model reasoning about the connection's real engine
  // sometimes answers dialect: "mongo" instead of the federation engine's
  // "duckdb" the schema actually requires, and that fails validation before
  // this override ever runs — even though the value gets thrown away either
  // way once forcedConnection is set.
  const rawInput = finalCall.input as Record<string, unknown>;
  if (forcedConnection) {
    rawInput.target = forcedConnection.target;
    rawInput.dialect = forcedConnection.dialect;
    rawInput.connections = [forcedConnection.name];
  }
  const plan = finalTool.schema.parse(rawInput);
  if (forcedConnection) {
    // The prompt for this case is deliberately terser (no single-vs-
    // federated bifurcation to explain) — if the model still wrote
    // federated-style connection-qualified table refs out of habit, the SQL
    // itself is now inconsistent with the target enforced above. Catch that
    // here with a clear error instead of letting it fail confusingly against
    // the real database (a qualified name that's syntactically valid SQL,
    // just wrong, sails through the guard and only breaks at execution).
    if (
      forcedConnection.target === "single" &&
      plan.sql.toLowerCase().includes(`${forcedConnection.name.toLowerCase()}.`)
    ) {
      throw new Error(
        `AI generated federated-style table qualification ("${forcedConnection.name}.schema.table") for a single-connection query — try rephrasing the question.`,
      );
    }
  }
  yield { type: "plan", plan };
  return {
    plan,
    responseMessages: result.responseMessages,
    finalToolCallId: finalCall.toolCallId,
  };
}

/**
 * Sibling to runPlanningAgent for a dashboard plan (N panels, each with its
 * own target/connections/sql/dialect) rather than one top-level query — the
 * generic bound and forced-connection override above assume a single query,
 * which a panel array doesn't fit. Same exploration loop/streaming/caching;
 * just no forced-connection rewrite of the raw tool input, since there's no
 * single top-level target/connections/dialect/sql to rewrite.
 */
export async function* runDashboardPlanningAgent<TPlan>(
  opts: RunPlanningAgentOptions<TPlan>,
): AsyncGenerator<AiAgentEvent<TPlan>, { plan: TPlan; responseMessages: ModelMessage[]; finalToolCallId: string }> {
  const {
    question,
    scope,
    autoDetectRelations,
    buildExtraRules,
    finalTool,
    signal,
    initialMessages,
    schemas,
    actor,
    rewriteRawInput,
  } = opts;
  assert(actor, "runDashboardPlanningAgent requires an actor for validate_panel's audit trail");
  const maxSteps = opts.maxSteps ?? AI_MAX_EXPLORATION_STEPS;
  const catalog = filterCatalogSchemas(await getCatalog({ scope }), scope, schemas);
  const skeleton = buildSkeleton(catalog, scope);
  const forcedConnection = resolveForcedConnection(catalog, scope);
  const extraSystemRules = buildExtraRules(forcedConnection);
  const today = todayInZone(await requestTimezone());

  const messages = initialMessages ?? [{ role: "user" as const, content: `Today: ${today}\n\n${question}` }];

  const tools = {
    ...createExplorationTools(catalog, scope, autoDetectRelations),
    validate_panel: createValidatePanelTool(actor),
    [finalTool.name]: tool({
      description: finalTool.description,
      inputSchema: finalTool.schema,
    }),
  };

  const channel = new Channel<AiAgentEvent<TPlan>>();
  channel.push({ type: "phase", phase: "exploring" });

  const genPromise = generateText({
    model: getAiModel(),
    abortSignal: signal,
    system: [
      {
        role: "system",
        content: systemPrompt(skeleton, extraSystemRules, finalTool.name),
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
    stopWhen: [hasToolCall(finalTool.name), stepCountIs(maxSteps)],
    prepareStep: ({ messages }) => (messages.length ? { messages: withCacheBreakpoint(messages) } : {}),
    onStepFinish: (step) => {
      logAiCall({ tool: finalTool.name, step: step.stepNumber }, step.request.messages, step.response.messages);
      for (const call of step.toolCalls) {
        if (call.toolName === finalTool.name) continue;
        channel.push({
          type: "tool_call",
          id: call.toolCallId,
          name: call.toolName,
          label: explorationToolLabel(call.toolName, call.input),
        });
      }
      for (const res of step.toolResults) {
        if (res.toolName === finalTool.name) continue;
        channel.push({
          type: "tool_result",
          id: res.toolCallId,
          name: res.toolName,
          summary: explorationToolSummary(res.toolName, res.output),
        });
      }
    },
  }).finally(() => channel.end());
  genPromise.catch(() => {});

  for await (const event of channel) {
    yield event;
  }

  const result = await genPromise;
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
      `AI couldn't settle on a dashboard after ${maxSteps} exploration steps — try a more specific prompt.`,
    );
  }
  yield { type: "phase", phase: "planning" };
  // Same reason runPlanningAgent overrides target/dialect/connections on its
  // raw input before parsing (see above): scoped to one connection, the
  // model sometimes still answers e.g. dialect:"mongo" for what has to be
  // dialect:"duckdb" (the federation engine), which fails schema validation
  // before there's ever a parsed plan to correct. rewriteRawInput lets the
  // caller (planDashboard) apply that same fix to each panel in its array,
  // which this function has no type knowledge of.
  const rawInput = finalCall.input as Record<string, unknown>;
  rewriteRawInput?.(rawInput, forcedConnection);
  const plan = finalTool.schema.parse(rawInput);
  yield { type: "plan", plan };
  return {
    plan,
    responseMessages: result.responseMessages,
    finalToolCallId: finalCall.toolCallId,
  };
}
