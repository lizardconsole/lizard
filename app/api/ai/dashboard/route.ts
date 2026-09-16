import { z } from "zod";
import { planDashboard } from "./plan";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  AI_MAX_SCOPE_CONNECTIONS,
  AI_DASHBOARD_MAX_EXPLORATION_STEPS,
  AI_MAX_EXPLORATION_STEPS_CEILING,
  AI_TEMPERATURE_DEFAULT,
} from "@/config";
import type { AiDashboardEvent } from "@/lib/types";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";

const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to plan against.")
      .max(
        AI_MAX_SCOPE_CONNECTIONS,
        `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`,
      ),
    autoDetectRelations: z.boolean().optional(),
    expandScope: z.boolean().optional(),
    wantsDateRange: z.boolean().default(true),
    maxExplorationSteps: z
      .number()
      .int()
      .min(4)
      .max(AI_MAX_EXPLORATION_STEPS_CEILING)
      .default(AI_DASHBOARD_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(AI_TEMPERATURE_DEFAULT),
    schemas: z.array(z.string()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 300;

async function* runDashboardGenerate(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiDashboardEvent, void, unknown> {
  yield* planDashboard(body.prompt, body.connections, {
    autoDetectRelations: body.autoDetectRelations ?? false,
    expandScope: body.expandScope ?? false,
    wantsDateRange: body.wantsDateRange,
    maxExplorationSteps: body.maxExplorationSteps,
    temperature: body.temperature,
    signal,
    initialMessages: undefined,
    schemas: body.schemas,
    actor: actorId,
  });
}

export async function POST(req: Request) {
  try {
    const { user, body } = await validateRequest(req, bodySchema);
    return sse(guardStream(runDashboardGenerate(body, user.id, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
