import { z } from "zod";
import { planQuery } from "@/app/api/ai";
import { aiSseRoute, executePlan } from "@/app/api/ai/sse";
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import type { AiQueryEvent } from "@/lib/types";

// `connections` is required and non-empty: there is no fleet-wide mode. See
// getCatalog — at a database per microservice, "ask across everything" means
// introspecting a thousand hosts and building a prompt no context window
// holds, so the scope comes from the UI on every request, capped.
const bodySchema = z.object({
  question: z.string().min(1),
  connections: z
    .array(z.string())
    .min(1, "Pick at least one connection to query.")
    .max(AI_MAX_SCOPE_CONNECTIONS, `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
  autoDetectRelations: z.boolean().optional(),
});

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Planning + execution as one async-generator pipeline, yielding SSE events
// (AiQueryEvent, shared verbatim with the client — see lib/types/ai.ts) as
// they happen: which tables the AI is reading, the SQL it lands on, then the
// result. `yield*` on planQuery both forwards its progress events and
// captures its return value (the finished plan) in one step.
async function* runQuery(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent> {
  const plan = yield* planQuery(body.question, body.connections, body.autoDetectRelations, signal);
  yield* executePlan(plan, actorId, signal);
}

export async function POST(req: Request) {
  return aiSseRoute(req, bodySchema, runQuery);
}
