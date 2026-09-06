import { z } from "zod";
import { planChart } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  AI_MAX_SCOPE_CONNECTIONS,
  AI_MAX_QUERY_RETRIES,
  AI_MAX_EXPLORATION_STEPS,
  AI_QUERY_MAX_EXPLORATION_STEPS_CEILING,
  AI_TEMPERATURE_DEFAULT,
} from "@/config";
import type { AiChartEvent, PlanChartResult } from "@/lib/types";
import { runGuardedQuery } from "@/lib/execute";
import { requireAllReadable } from "@/lib/auth/session";
import { logAiError } from "@/lib/logger";
import type { ModelMessage } from "ai";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";

const variableSchema = z.object({
  name: z.string(),
  label: z.string(),
  type: z.string(),
  value: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

// `connections` is required and non-empty — no fleet-wide mode; see
// ../query/route.ts and getCatalog.
const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to chart.")
      .max(
        AI_MAX_SCOPE_CONNECTIONS,
        `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`,
      ),
    variables: z.array(variableSchema).optional(),
    autoDetectRelations: z.boolean().optional(),
    // Narrows `connections` to just these schema names — only meaningful (and
    // only ever sent by the UI) for a single postgres connection.
    schemas: z.array(z.string()).optional(),
    maxExplorationSteps: z
      .number()
      .int()
      .min(4)
      .max(AI_QUERY_MAX_EXPLORATION_STEPS_CEILING)
      .default(AI_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(AI_TEMPERATURE_DEFAULT),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Planning + preview execution as one async-generator pipeline yielding SSE
// events, exactly like /api/ai/query. If execution fails, the error is fed
// back to the agent so it can write a corrected query, capped to a configurable
// retry limit.
async function* runChart(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiChartEvent, void, unknown> {
  let initialMessages: ModelMessage[] | undefined = undefined;
  let attempts = 0;

  while (attempts <= AI_MAX_QUERY_RETRIES) {
    if (signal.aborted) return;
    const { spec, responseMessages, finalToolCallId }: PlanChartResult = yield* planChart(
      body.prompt,
      body.connections,
      {
        variables: body.variables,
        autoDetectRelations: body.autoDetectRelations ?? false,
        signal,
        initialMessages,
        schemas: body.schemas,
        maxExplorationSteps: body.maxExplorationSteps,
        temperature: body.temperature,
      },
    );

    yield { type: "phase", phase: "executing" };
    try {
      await requireAllReadable(spec.query.connections);
      const { target, connections, sql, dialect } = spec.query;
      const result = await runGuardedQuery({ target, connections, sql, dialect }, { actor: actorId, signal });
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

      // Feed error back as the result of the submit_chart_plan tool call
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
    return sse(guardStream(runChart(body, user.id, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
