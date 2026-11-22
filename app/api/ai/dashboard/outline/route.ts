import { z } from "zod";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import { LLM_MAX_SCOPE_CONNECTIONS, LLM_TEMPERATURE_DEFAULT } from "@/config";
import type { AiDashboardOutlineEvent } from "@/lib/types";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { planDashboardOutline } from "./outline";

const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to plan against.")
      .max(LLM_MAX_SCOPE_CONNECTIONS, `Pick at most ${LLM_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
    wantsDateRange: z.boolean().default(true),
    temperature: z.number().min(0).max(1).default(LLM_TEMPERATURE_DEFAULT),
    schemas: z.array(z.string()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 120;

async function* runOutline(body: z.infer<typeof bodySchema>, actor: string, signal: AbortSignal): AsyncGenerator<AiDashboardOutlineEvent> {
  const outline = yield* planDashboardOutline({
    prompt: body.prompt,
    scope: body.connections,
    schemas: body.schemas,
    wantsDateRange: body.wantsDateRange,
    temperature: body.temperature,
    actor,
    signal,
  });
  yield { type: "outline", outline };
}

export async function POST(req: Request) {
  try {
    const { user, body } = await validateRequest(req, bodySchema);
    return sse(guardStream(runOutline(body, user.id, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
