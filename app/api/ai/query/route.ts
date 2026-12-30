import { z } from "zod";
import { planQuery } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  LLM_MAX_SCOPE_CONNECTIONS,
  LLM_MAX_QUERY_RETRIES,
  LLM_MAX_EXPLORATION_STEPS,
  LLM_MAX_EXPLORATION_STEPS_CEILING,
  LLM_DEFAULT_TEMPERATURE,
  LLM_QUERY_HISTORY_MESSAGES,
} from "@/config";
import type { AiQueryEvent, PlanQueryResult, QueryResult } from "@/lib/types";
import { aiQueryPlanSchema } from "@/lib/schemas/ai-plan";
import { runGuardedQuery } from "@/lib/execute";
import { actorOf, type Actor } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { connectionNamesById } from "@/lib/metadata/dashboard";
import { logAiError } from "@/lib/logger";
import type { ModelMessage } from "ai";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { requestTimezone, todayInZone } from "@/lib/timezone";
import { capped } from "@/lib/utils";
import { isDatabaseUnavailable } from "../dashboard/verification";
import { todayQuestion } from "../prompts";

const historyTurnSchema = z.object({
  question: z.string(),
  plan: aiQueryPlanSchema,
  error: z.string().optional(),
});

type HistoryTurn = z.infer<typeof historyTurnSchema>;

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
    temperature: z.number().min(0).max(1).default(LLM_DEFAULT_TEMPERATURE),
    history: z.array(historyTurnSchema).default([]),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 120;

function summarizeTurn({ plan, error }: HistoryTurn, nameById: Map<string, string>): string {
  const names = plan.connections.map((id) => nameById.get(id) ?? id);
  const scope = plan.target === "federated" ? `federated: ${names.join(", ")}` : `${names[0]} (${plan.dialect})`;
  const [label, fence] = plan.dialect === "mongo" ? ["MongoDB", "js"] : ["SQL", "sql"];
  const summary = `${plan.explanation}\n\n${label} (${scope}):\n\`\`\`${fence}\n${plan.sql}\n\`\`\``;
  return error ? `${summary}\n\nThis query failed: ${error}` : summary;
}

async function historyMessages(history: HistoryTurn[]): Promise<ModelMessage[]> {
  const nameById = await connectionNamesById(history.flatMap((t) => t.plan.connections));
  const messages = history.flatMap((turn): ModelMessage[] => [
    { role: "user", content: turn.question },
    { role: "assistant", content: summarizeTurn(turn, nameById) },
  ]);
  return capped(messages, LLM_QUERY_HISTORY_MESSAGES, { fromEnd: true });
}

interface PlanResultOptions {
  actor: Actor;
  signal: AbortSignal;
}

async function planResult({ plan, execution }: PlanQueryResult, options: PlanResultOptions): Promise<QueryResult> {
  await permission.connections(plan.connections);
  if (execution?.failure !== undefined) throw execution.failure;
  if (execution?.result) return execution.result;
  const { target, connections, sql, dialect } = plan;
  return runGuardedQuery({ target, connections, sql, dialect }, options);
}

async function* runQuery(
  body: z.infer<typeof bodySchema>,
  actor: Actor,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent, void, unknown> {
  const today = todayInZone(await requestTimezone());

  let initialMessages: ModelMessage[] | undefined;
  if (body.history.length > 0) {
    initialMessages = [...(await historyMessages(body.history)), { role: "user", content: todayQuestion(today, body.question) }];
  }
  let attempts = 0;

  while (attempts <= LLM_MAX_QUERY_RETRIES) {
    if (signal.aborted) return;
    const planned: PlanQueryResult = yield* planQuery(body.question, body.connections, {
      autoDetectRelations: body.autoDetectRelations,
      signal,
      actor,
      initialMessages,
      schemas: body.schemas,
      maxExplorationSteps: body.maxExplorationSteps,
      temperature: body.temperature,
    });

    yield { type: "phase", phase: "executing" };
    try {
      yield { type: "result", result: await planResult(planned, { actor, signal }) };
      return;
    } catch (e) {
      logAiError(e);
      attempts++;
      const errorMsg = errorMessage(e);

      if (attempts > LLM_MAX_QUERY_RETRIES || isDatabaseUnavailable(e)) {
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
        ...planned.responseMessages,
        {
          role: "tool" as const,
          content: [
            {
              type: "tool-result" as const,
              toolCallId: planned.finalToolCallId,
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
    return sse(guardStream(runQuery(body, actorOf(user), req.signal)));
  } catch (e) {
    return fail(e);
  }
}
