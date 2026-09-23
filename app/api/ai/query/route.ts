import { z } from "zod";
import { planQuery } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  AI_MAX_SCOPE_CONNECTIONS,
  AI_MAX_QUERY_RETRIES,
  AI_MAX_EXPLORATION_STEPS,
  AI_MAX_EXPLORATION_STEPS_CEILING,
  AI_TEMPERATURE_DEFAULT,
  AI_QUERY_HISTORY_MESSAGES,
} from "@/config";
import type { AiQueryEvent, PlanQueryResult } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { runGuardedQuery } from "@/lib/execute";
import { requireAllReadable } from "@/lib/auth/session";
import { logAiError } from "@/lib/logger";
import type { ModelMessage } from "ai";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { capped } from "@/lib/utils";

const MESSAGES_PER_CONVERSATION_LIMIT = 50;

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
    schemas: z.array(z.string()).optional(),
    maxExplorationSteps: z
      .number()
      .int()
      .min(4)
      .max(AI_MAX_EXPLORATION_STEPS_CEILING)
      .default(AI_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(AI_TEMPERATURE_DEFAULT),
    conversation: z.array(z.unknown()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 120;

function summarizePlan(plan: AiQueryPlan): string {
  const scope =
    plan.target === "federated"
      ? `federated: ${plan.connections.join(", ")}`
      : `${plan.connections[0]} (${plan.dialect})`;
  return `${plan.explanation}\n\nSQL (${scope}):\n\`\`\`sql\n${plan.sql}\n\`\`\``;
}

async function* runQuery(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent, void, unknown> {
  const priorConversation: ModelMessage[] = (body.conversation as ModelMessage[] | undefined) ?? [];
  const cappedPrior = capped(priorConversation, AI_QUERY_HISTORY_MESSAGES, { fromEnd: true });
  const today = todayInZone(await requestTimezone());

  let initialMessages: ModelMessage[] | undefined = body.conversation
    ? [...cappedPrior, { role: "user" as const, content: `Today: ${today}\n\n${body.question}` }]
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
      yield {
        type: "conversation",
        messages: capped(
          [
            ...priorConversation,
            { role: "user" as const, content: body.question },
            { role: "assistant" as const, content: summarizePlan(plan) },
          ],
          MESSAGES_PER_CONVERSATION_LIMIT,
          { fromEnd: true },
        ),
      };
      yield { type: "result", result };
      return;
    } catch (e) {
      logAiError(e);
      attempts++;
      const errorMsg = e instanceof Error ? e.message : String(e);

      if (attempts > AI_MAX_QUERY_RETRIES) {
        yield { type: "error", message: errorMsg };
        return;
      }

      yield {
        type: "tool_call",
        id: `retry_${attempts}`,
        name: "retry_query",
        label: `Query failed: ${errorMsg}. Retrying (attempt ${attempts}/${AI_MAX_QUERY_RETRIES})…`,
      };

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
