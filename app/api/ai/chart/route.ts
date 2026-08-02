import { z } from "zod";
import { planChart } from "@/app/api/ai";
import { aiSseRoute, executePlan } from "@/app/api/ai/sse";
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import type { AiChartEvent } from "@/lib/types";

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
const bodySchema = z.object({
  prompt: z.string().min(1),
  connections: z
    .array(z.string())
    .min(1, "Pick at least one connection to chart.")
    .max(AI_MAX_SCOPE_CONNECTIONS, `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
  variables: z.array(variableSchema).optional(),
  autoDetectRelations: z.boolean().optional(),
});

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Planning + preview execution as one async-generator pipeline yielding SSE
// events, exactly like /api/ai/query. This used to await the whole thing and
// return JSON, which meant the model could explore the schema for a minute
// behind a bare spinner; the agent was already emitting progress, it was just
// being discarded. `yield*` forwards planChart's events and captures the
// finished spec in one step.
async function* runChart(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiChartEvent> {
  const spec = yield* planChart(
    body.prompt,
    body.connections,
    body.variables as any,
    body.autoDetectRelations ?? false,
    signal,
  );
  yield* executePlan(spec.query, actorId, signal);
}

export async function POST(req: Request) {
  return aiSseRoute(req, bodySchema, runChart);
}
