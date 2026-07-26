// Shared tool-calling core behind planQuery/planChart (./index.ts): instead
// of handing the model a full schema dump, it gets a name-only skeleton plus
// tools to look up exactly the tables it needs, and stops the loop by
// calling a caller-supplied terminal tool whose input *is* the structured
// plan being asked for (no separate structured-output pass needed).
//
// Exposed as an async generator: callers that want live progress (the
// /api/ai/query route) drive it with `for await`/`yield*`; callers that just
// want the finished plan (planChart) drain it with drainPlan below.
import { generateText, tool, hasToolCall, stepCountIs } from "ai";
import type { z } from "zod";
import type { AiAgentEvent, Catalog, QueryTarget, SqlDialect } from "@/lib/types";
import { getCatalog } from "@/lib/introspect/catalog";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import { logAiUsage, logAiCall } from "@/lib/logger";
import { AI_MAX_EXPLORATION_STEPS } from "@/config";
import { getAiModel } from "./provider";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "./tools";
import { systemPrompt } from "./prompts/system";

interface FinalTool<TPlan> {
  name: string;
  description: string;
  schema: z.ZodType<TPlan>;
}

function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
}

function connectionNameResolver(catalog: Catalog): (id: string) => string {
  const byId = new Map(catalog.connections.map((c) => [c.connectionId, c.connectionName]));
  return (id) => byId.get(id) ?? id;
}

// The "ls -R" equivalent — names only, cheap enough to always include in
// full so the model knows what exists and where to look before spending a
// tool call (describe_table/get_relations, see ./tools) on the details.
function buildSkeleton(catalog: Catalog, scope?: string[]): string {
  const parts: string[] = [];
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    parts.push(`connection ${conn.connectionName} (${conn.engine} database "${conn.database}")`);
    for (const schema of conn.schemas) {
      for (const t of schema.tables) {
        const comment = t.comment ? ` — ${t.comment}` : "";
        parts.push(
          `  ${schema.name}.${t.name} (~${t.rowEstimate} rows${t.kind === "view" ? ", view" : ""})${comment}`,
        );
      }
    }
  }
  const resolveConnectionName = connectionNameResolver(catalog);
  for (const v of catalog.virtualFks) {
    if (!inScope(resolveConnectionName(v.fromConnection), scope) || !inScope(resolveConnectionName(v.toConnection), scope))
      continue;
    parts.push(
      `VIRTUAL FK: ${resolveConnectionName(v.fromConnection)}.${v.fromSchema}.${v.fromTable} → ${vfkSummary(v, resolveConnectionName)}`,
    );
  }
  return parts.join("\n");
}

// What target/dialect/connections must be when the UI scope has already
// narrowed the question to exactly one connection — there's no ambiguity
// left to ask the model to resolve. Mongo has no native SQL dialect, so a
// mongo-only scope still has to go through the federated/duckdb engine (it
// already handles a single attached connection fine); every other engine
// maps straight to a "single" target in its own dialect.
export interface ForcedConnection {
  name: string;
  target: QueryTarget;
  dialect: SqlDialect;
}

function resolveForcedConnection(catalog: Catalog, scope?: string[]): ForcedConnection | null {
  if (!scope || scope.length !== 1) return null;
  const conn = catalog.connections.find((c) => c.connectionName === scope[0] && !c.error);
  if (!conn) return null;
  if (conn.engine === "mongo") return { name: conn.connectionName, target: "federated", dialect: "duckdb" };
  return { name: conn.connectionName, target: "single", dialect: conn.engine };
}

interface RunPlanningAgentOptions<TPlan> {
  question: string;
  scope?: string[];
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
  signal?: AbortSignal;
}

// Minimal push/pull bridge from generateText's synchronous onStepFinish
// callback into an async-iterable the generator below can yield from live,
// instead of buffering progress until the whole tool loop finishes.
function createChannel<T>() {
  const queue: T[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  return {
    push(value: T) {
      queue.push(value);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    async *stream(): AsyncGenerator<T> {
      while (true) {
        while (queue.length) yield queue.shift() as T;
        if (ended) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

export async function* runPlanningAgent<
  TPlan extends { target: QueryTarget; dialect: SqlDialect; connections: string[]; sql: string },
>(
  opts: RunPlanningAgentOptions<TPlan>,
): AsyncGenerator<AiAgentEvent<TPlan>, TPlan> {
  const { question, scope, buildExtraRules, finalTool, signal } = opts;
  const catalog = await getCatalog({ scope });
  const skeleton = buildSkeleton(catalog, scope);
  const forcedConnection = resolveForcedConnection(catalog, scope);
  const extraSystemRules = buildExtraRules(forcedConnection);

  // Each question is independent — no prior turns are replayed into the
  // prompt. This isn't a chat: every request re-explores the schema from
  // scratch anyway, so carrying old Q&A text forward would only add cost
  // and risk the model conflating an unrelated earlier question.
  const messages = [{ role: "user" as const, content: question }];

  const tools = {
    ...createExplorationTools(catalog, scope),
    [finalTool.name]: tool({
      description: finalTool.description,
      inputSchema: finalTool.schema,
    }),
  };

  const channel = createChannel<AiAgentEvent<TPlan>>();
  channel.push({ type: "phase", phase: "exploring" });

  const genPromise = generateText({
    model: getAiModel(),
    abortSignal: signal,
    // The system prompt (skeleton + rules) is identical on every step of
    // this loop — mark it as an Anthropic cache breakpoint so steps 2..N
    // read it from cache instead of reprocessing it at full price. A no-op,
    // safely ignored, on providers other than Anthropic.
    system: [
      {
        role: "system",
        content: systemPrompt(skeleton, extraSystemRules, finalTool.name),
        providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
      },
    ],
    messages,
    tools,
    stopWhen: [hasToolCall(finalTool.name), stepCountIs(AI_MAX_EXPLORATION_STEPS)],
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

  for await (const event of channel.stream()) {
    yield event;
  }

  const result = await genPromise;
  logAiUsage(
    { tool: finalTool.name, steps: result.steps.length },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
    },
  );

  const finalCall = result.toolCalls.find((c) => c.toolName === finalTool.name);
  if (!finalCall) {
    throw new Error(
      `AI couldn't settle on a query after ${AI_MAX_EXPLORATION_STEPS} exploration steps — try a more specific question.`,
    );
  }
  yield { type: "phase", phase: "planning" };
  const plan = finalTool.schema.parse(finalCall.input);
  // Belt and suspenders: when the UI scope already pins this to one
  // connection, don't trust the model to have gotten target/dialect right
  // even though the prompt told it there was nothing to decide — enforce it.
  if (forcedConnection) {
    plan.target = forcedConnection.target;
    plan.dialect = forcedConnection.dialect;
    plan.connections = [forcedConnection.name];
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
  return plan;
}

// For callers that only want the finished plan and don't care about
// intermediate progress (planChart) — drains the generator, discarding
// yielded events, and returns its final `return` value.
export async function drainPlan<TPlan>(gen: AsyncGenerator<unknown, TPlan>): Promise<TPlan> {
  let step = await gen.next();
  while (!step.done) step = await gen.next();
  return step.value;
}
