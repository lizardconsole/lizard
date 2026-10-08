import { z } from "zod";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { runFixAgent } from "../validation-agent";
import type { AiAgentEvent, QuerySpec } from "@/lib/types";
import { sse } from "@/lib/sse";
import { fail } from "@/lib/api";
import { AI_MAX_EXPLORATION_STEPS_CEILING } from "@/config";

const bodySchema = z.object({
  title: z.string(),
  query: querySpecSchema,
  error: z.string().min(1),
  requiredColumns: z.array(z.string()).optional(),
  connections: z.array(z.string()).min(1),
  schemas: z.array(z.string()).default([]),
  temperature: z.number().min(0).max(1).optional(),
  maxExplorationSteps: z.number().int().min(1).max(AI_MAX_EXPLORATION_STEPS_CEILING).optional(),
  autoDetectRelations: z.boolean().optional(),
  expandScope: z.boolean().optional(),
  hasVariables: z.boolean().default(false),
});

export const maxDuration = 120;

async function* runFixPanel(body: z.infer<typeof bodySchema>, signal: AbortSignal): AsyncGenerator<AiAgentEvent<QuerySpec>> {
  const fixes = yield* runFixAgent(
    [
      {
        id: "panel",
        title: body.title,
        query: body.query,
        error: body.error,
        requiredColumns: body.requiredColumns,
      },
    ],
    {
      scope: body.connections,
      schemas: body.schemas,
      temperature: body.temperature,
      maxSteps: body.maxExplorationSteps,
      autoDetectRelations: body.autoDetectRelations,
      expandScope: body.expandScope,
      hasVariables: body.hasVariables,
      signal,
    },
  );
  const fixed = fixes.get("panel");
  if (!fixed) {
    yield { type: "error", message: "The AI couldn't find a fix for this query." };
    return;
  }
  yield { type: "plan", plan: fixed };
}

export async function POST(req: Request) {
  try {
    const { body } = await validateRequest(req, bodySchema);
    return sse(guardStream(runFixPanel(body, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
