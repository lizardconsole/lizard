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
import type { AiAgentEvent } from "@/lib/types";
import { getCatalog } from "@/lib/introspect/catalog";
import { logAiUsage } from "@/lib/logger";
import { AI_MAX_EXPLORATION_STEPS } from "@/config";
import { getAiModel } from "./provider";
import { buildSkeleton } from "./catalog-tools";
import { createExplorationTools, explorationToolLabel, explorationToolSummary } from "./tools";

interface FinalTool<TPlan> {
  name: string;
  description: string;
  schema: z.ZodType<TPlan>;
}

interface RunPlanningAgentOptions<TPlan> {
  question: string;
  scope?: string[];
  extraSystemRules: string;
  finalTool: FinalTool<TPlan>;
  // Aborting stops the tool loop's LLM calls immediately (generateText's own
  // abortSignal support) — the caller wires this to the client's Stop button
  // via the HTTP request's own AbortSignal, so cost stops accruing the
  // moment they ask it to, not just when the client stops listening.
  signal?: AbortSignal;
}

function systemPrompt(skeleton: string, extraSystemRules: string, finalToolName: string): string {
  return `You are Lizard's SQL planner for a fleet of Postgres and MySQL microservice databases. Today is ${new Date().toISOString().slice(0, 10)}.

You are NOT given full table schemas up front — only this name-level skeleton of what exists:

${skeleton}

Use the tools available to you to look up exactly the tables you need — never guess column names. Call ${finalToolName} exactly once, when you're ready, with the finished plan; that ends the process, so don't call it until you've described every table your SQL references. Work efficiently: request several tool calls in the same turn when you can instead of one at a time, and don't explore tables you have no reason to need.

RULES (strict):
- SELECT only. One single statement. No comments. No semicolons. Never any DML/DDL.
${extraSystemRules}`;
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

export async function* runPlanningAgent<TPlan>(
  opts: RunPlanningAgentOptions<TPlan>,
): AsyncGenerator<AiAgentEvent<TPlan>, TPlan> {
  const { question, scope, extraSystemRules, finalTool, signal } = opts;
  const catalog = await getCatalog();
  const skeleton = buildSkeleton(catalog, scope);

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
