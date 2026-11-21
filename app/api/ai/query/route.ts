import { z } from "zod";
import { planQuery } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  LLM_MAX_SCOPE_CONNECTIONS,
  LLM_MAX_QUERY_RETRIES,
  LLM_MAX_EXPLORATION_STEPS,
  LLM_MAX_EXPLORATION_STEPS_CEILING,
  LLM_TEMPERATURE_DEFAULT,
  LLM_QUERY_HISTORY_MESSAGES,
} from "@/config";
import type { AiQueryEvent, PlanQueryResult } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { runGuardedQuery } from "@/lib/execute";
import { permission } from "@/lib/auth/permission";
import { logAiError } from "@/lib/logger";
import type { ModelMessage } from "ai";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { capped } from "@/lib/utils";
import { todayQuestion } from "../prompts";

const MESSAGES_PER_CONVERSATION_LIMIT = 50;

const bodySchema = z
  .object({
    question: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to query.")
      .max(LLM_MAX_SCOPE_CONNECTIONS, `Pick at most ${LLM_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
    autoDetectRelations: z.boolean().optional(),
    schemas: z.array(z.string()).optional(),
    maxExplorationSteps: z.number().int().min(4).max(LLM_MAX_EXPLORATION_STEPS_CEILING).default(LLM_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(LLM_TEMPERATURE_DEFAULT),
    conversation: z.array(z.unknown()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 120;

function summarizePlan(plan: AiQueryPlan): string {
  const scope = plan.target === "federated" ? `federated: ${plan.connections.join(", ")}` : `${plan.connections[0]} (${plan.dialect})`;
  const [label, fence] = plan.dialect === "mongo" ? ["MongoDB", "js"] : ["SQL", "sql"];
  return `${plan.explanation}\n\n${label} (${scope}):\n\`\`\`${fence}\n${plan.sql}\n\`\`\``;
}

async function* runQuery(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent, void, unknown> {
  const priorConversation: ModelMessage[] = (body.conversation as ModelMessage[] | undefined) ?? [];
  const cappedPrior = capped(priorConversation, LLM_QUERY_HISTORY_MESSAGES, { fromEnd: true });
  const today = todayInZone(await requestTimezone());

  let initialMessages: ModelMessage[] | undefined = body.conversation
    ? [...cappedPrior, { role: "user" as const, content: todayQuestion(today, body.question) }]
    : undefined;
  let attempts = 0;

  while (attempts <= LLM_MAX_QUERY_RETRIES) {
    if (signal.aborted) return;
    const { plan, responseMessages, finalToolCallId }: PlanQueryResult = yield* planQuery(body.question, body.connections, {
      autoDetectRelations: body.autoDetectRelations,
      signal,
      actor: actorId,
      initialMessages,
      schemas: body.schemas,
      maxExplorationSteps: body.maxExplorationSteps,
      temperature: body.temperature,
    });

    yield { type: "phase", phase: "executing" };
    try {
      await permission.connections(plan.connections);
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

      if (attempts > LLM_MAX_QUERY_RETRIES) {
        yield { type: "error", message: errorMsg };
        return;
      }

      yield {
        type: "tool_call",
        id: `retry_${attempts}`,
        name: "retry_query",
        label: `Query failed: ${errorMsg}. Retrying (attempt ${attempts}/${LLM_MAX_QUERY_RETRIES})…`,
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
