import { z } from "zod";
import { planQuery } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  AI_MAX_SCOPE_CONNECTIONS,
  AI_MAX_QUERY_RETRIES,
  AI_MAX_EXPLORATION_STEPS,
  AI_MAX_EXPLORATION_STEPS_CEILING,
  AI_TEMPERATURE_DEFAULT,
} from "@/config";
import type { AiQueryEvent, AiQueryPlan, PlanQueryResult } from "@/lib/types";
import { runGuardedQuery } from "@/lib/execute";
import { requireAllReadable } from "@/lib/auth/session";
import { logAiError } from "@/lib/logger";
import type { ModelMessage } from "ai";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";

const bodySchema = z
  .object({
    question: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to query.")
      .max(
        AI_MAX_SCOPE_CONNECTIONS,
        `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`,
      ),
    autoDetectRelations: z.boolean().optional(),
    expandScope: z.boolean().optional(),
    // Narrows `connections` to just these schema names — only meaningful (and
    // only ever sent by the UI) for a single postgres connection.
    schemas: z.array(z.string()).optional(),
    maxExplorationSteps: z
      .number()
      .int()
      .min(4)
      .max(AI_MAX_EXPLORATION_STEPS_CEILING)
      .default(AI_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(AI_TEMPERATURE_DEFAULT),
    // Opaque conversation state from a prior "conversation" SSE event, sent
    // back so a follow-up question keeps model context. The client only ever
    // round-trips this — it's never hand-constructed — so there's no value in
    // modeling ModelMessage's full union here.
    conversation: z.array(z.unknown()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Condensed to question + a plain-text summary of the resolved plan — NOT
// the raw tool-calls/tool-results/exploration reasoning that produced it.
// That raw trace is what the model needs to correct itself within ONE
// question's own retry-on-failure loop (see the retry branch below, which
// still uses it), but replaying it across turns forever was actively
// harmful, not just wasteful: the model would read back its own past
// exploration and uncertainty ("wait, my previous plan assumed X, that was
// a mistake...") and get confused about the CURRENT question by it. All a
// follow-up needs is "what was asked and what query answered it" — the
// summary carries the SQL itself, so "now filter to last quarter" still has
// something concrete to extend.
function summarizePlan(plan: AiQueryPlan): string {
  const scope =
    plan.target === "federated"
      ? `federated: ${plan.connections.join(", ")}`
      : `${plan.connections[0]} (${plan.dialect})`;
  return `${plan.explanation}\n\nSQL (${scope}):\n${plan.sql}`;
}

// Planning + execution as one async-generator pipeline, yielding SSE events
// (AiQueryEvent, shared verbatim with the client — see lib/types/ai.ts) as
// they happen: which tables the AI is reading, the SQL it lands on, then the
// result. If execution fails, the error is fed back to the agent so it can
// write a corrected query, capped to a configurable retry limit.
async function* runQuery(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent, void, unknown> {
  // The condensed history from prior turns (see summarizePlan above) — kept
  // separate from initialMessages below, which mutates with raw retry
  // context for THIS question only. Whatever happens during retries, the
  // conversation this route yields on success is always "prior condensed
  // history + this question + this turn's summary," never retry noise.
  const priorConversation: ModelMessage[] = (body.conversation as ModelMessage[] | undefined) ?? [];

  // A client-sent conversation seeds the loop with prior turns plus this new
  // question, so the model picks up where the last turn left off. Absent a
  // conversation, this is undefined and planQuery falls back to a bare
  // question — same as before multi-turn existed.
  let initialMessages: ModelMessage[] | undefined = body.conversation
    ? [...priorConversation, { role: "user" as const, content: body.question }]
    : undefined;
  let attempts = 0;

  while (attempts <= AI_MAX_QUERY_RETRIES) {
    if (signal.aborted) return;
    const { plan, responseMessages, finalToolCallId }: PlanQueryResult = yield* planQuery(
      body.question,
      body.connections,
      {
        autoDetectRelations: body.autoDetectRelations,
        expandScope: body.expandScope,
        signal,
        initialMessages,
        schemas: body.schemas,
        maxExplorationSteps: body.maxExplorationSteps,
        temperature: body.temperature,
      },
    );

    yield { type: "phase", phase: "executing" };
    try {
      await requireAllReadable(plan.connections);
      const { target, connections, sql, dialect } = plan;
      const result = await runGuardedQuery({ target, connections, sql, dialect }, { actor: actorId, signal });
      // What the client holds and sends back as `conversation` on its next
      // question — condensed (see summarizePlan above), not the raw
      // responseMessages/tool-result this turn's own planning produced.
      yield {
        type: "conversation",
        messages: [
          ...priorConversation,
          { role: "user" as const, content: body.question },
          { role: "assistant" as const, content: summarizePlan(plan) },
        ],
      };
      yield { type: "result", result };
      return; // Success!
    } catch (e) {
      logAiError(e);
      attempts++;
      const errorMsg = e instanceof Error ? e.message : String(e);

      if (attempts > AI_MAX_QUERY_RETRIES) {
        yield { type: "error", message: errorMsg };
        return;
      }

      // Show retry progress in the trace
      yield {
        type: "tool_call",
        id: `retry_${attempts}`,
        name: "retry_query",
        label: `Query failed: ${errorMsg}. Retrying (attempt ${attempts}/${AI_MAX_QUERY_RETRIES})…`,
      };

      // Feed error back as the result of the submit_plan tool call
      const baseMessages: ModelMessage[] = initialMessages ?? [{ role: "user" as const, content: body.question }];
      initialMessages = [
        ...baseMessages,
        ...responseMessages,
        {
          role: "tool" as const,
          content: [
            {
              type: "tool-result" as const,
              toolCallId: finalToolCallId,
              toolName: "submit_plan",
              output: {
                type: "json",
                value: {
                  success: false,
                  error: errorMsg,
                },
              },
            },
          ],
        },
      ];
    }
  }
}

export async function POST(req: Request) {
  try {
    const { user, body } = await validateRequest(req, bodySchema);
    return sse(guardStream(runQuery(body, user.id, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
