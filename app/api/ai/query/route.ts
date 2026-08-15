import { z } from "zod";
import { planQuery } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import { AI_MAX_SCOPE_CONNECTIONS, AI_MAX_QUERY_RETRIES } from "@/config";
import type { AiQueryEvent, AiQueryPlan } from "@/lib/types";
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

const bodySchema = z.object({
  question: z.string().min(1),
  connections: z
    .array(z.string())
    .min(1, "Pick at least one connection to query.")
    .max(AI_MAX_SCOPE_CONNECTIONS, `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
  autoDetectRelations: z.boolean().optional(),
  variables: z.array(variableSchema).optional(),
});

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Planning + execution as one async-generator pipeline, yielding SSE events
// (AiQueryEvent, shared verbatim with the client — see lib/types/ai.ts) as
// they happen: which tables the AI is reading, the SQL it lands on, then the
// result. If execution fails, the error is fed back to the agent so it can
// write a corrected query, capped to a configurable retry limit.
async function* runQuery(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent> {
  let initialMessages: ModelMessage[] | undefined = undefined;
  let attempts = 0;

  while (attempts <= AI_MAX_QUERY_RETRIES) {
    if (signal.aborted) return;
    let plan: AiQueryPlan;
    let responseMessages: ModelMessage[];
    let finalToolCallId: string;

    const planResult = yield* planQuery(
      body.question,
      body.connections,
      body.autoDetectRelations,
      signal,
      initialMessages,
      body.variables as any,
    );
    plan = planResult.plan;
    responseMessages = planResult.responseMessages;
    finalToolCallId = planResult.finalToolCallId;

    yield { type: "phase", phase: "executing" };
    try {
      await requireAllReadable(plan.connections);
      const { target, connections, sql, dialect } = plan;
      const result = await runGuardedQuery({ target, connections, sql, dialect }, actorId, signal);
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
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}

