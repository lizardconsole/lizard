import { z } from "zod";
import { planChart } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  LLM_MAX_SCOPE_CONNECTIONS,
  LLM_MAX_QUERY_RETRIES,
  LLM_MAX_EXPLORATION_STEPS,
  LLM_MAX_EXPLORATION_STEPS_CEILING,
  LLM_DEFAULT_TEMPERATURE,
} from "@/config";
import { VIEW_HINTS, type AiChartEvent, type DashboardVariable, type PlanChartResult } from "@/lib/types";
import { runGuardedQuery } from "@/lib/execute";
import { MissingVariablesError, substituteVariables } from "@/lib/dashboard-variables";
import { actorOf, type Actor } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { logAiError } from "@/lib/logger";
import type { ModelMessage } from "ai";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { isDatabaseUnavailable } from "../dashboard/verification";

const variableSchema = z.object({
  name: z.string(),
  label: z.string(),
  type: z.string(),
  value: z.string().default(""),
  from: z.string().default(""),
  to: z.string().default(""),
});

const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to chart.")
      .max(LLM_MAX_SCOPE_CONNECTIONS, `Pick at most ${LLM_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
    variables: z.array(variableSchema).default([]),
    autoDetectRelations: z.boolean().optional(),
    schemas: z.array(z.string()).optional(),
    maxExplorationSteps: z.number().int().min(4).max(LLM_MAX_EXPLORATION_STEPS_CEILING).default(LLM_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(LLM_DEFAULT_TEMPERATURE),
    viewType: z.enum(VIEW_HINTS).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 120;

async function* runChart(
  body: z.infer<typeof bodySchema>,
  actor: Actor,
  signal: AbortSignal,
): AsyncGenerator<AiChartEvent, void, unknown> {
  let initialMessages: ModelMessage[] | undefined = undefined;
  let attempts = 0;

  while (attempts <= LLM_MAX_QUERY_RETRIES) {
    if (signal.aborted) return;
    const { panel, responseMessages, finalToolCallId }: PlanChartResult = yield* planChart(body.prompt, body.connections, {
      variables: body.variables,
      autoDetectRelations: body.autoDetectRelations ?? false,
      signal,
      actor,
      initialMessages,
      schemas: body.schemas,
      maxExplorationSteps: body.maxExplorationSteps,
      temperature: body.temperature,
      viewType: body.viewType,
    });

    yield { type: "phase", phase: "executing" };
    try {
      const { connections, spec } = panel;
      await permission.connections(connections);
      const { target, sql, dialect } = spec.query;
      const substituted = substituteVariables(sql, (body.variables ?? []) as DashboardVariable[], dialect);
      const result = await runGuardedQuery({ target, connections, sql: substituted, dialect }, { actor, signal });
      yield { type: "result", result };
      return;
    } catch (e) {
      if (e instanceof MissingVariablesError) {
        yield { type: "error", message: e.message };
        return;
      }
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

      const baseMessages: ModelMessage[] = initialMessages ?? [{ role: "user" as const, content: body.prompt }];
      initialMessages = [
        ...baseMessages,
        ...responseMessages,
        {
          role: "tool" as const,
          content: [
            {
              type: "tool-result" as const,
              toolCallId: finalToolCallId,
              toolName: "submit_chart_plan",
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
    return sse(guardStream(runChart(body, actorOf(user), req.signal)));
  } catch (e) {
    return fail(e);
  }
}
