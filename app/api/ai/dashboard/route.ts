import { z } from "zod";
import { planDashboard } from "@/app/api/ai";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import type { AiDashboardEvent } from "@/lib/types";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";

// `connections` is required and non-empty — no fleet-wide mode; see
// ../query/route.ts and getCatalog.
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
    // Narrows `connections` to just these schema names — only meaningful (and
    // only ever sent by the UI) for a single postgres connection.
    schemas: z.array(z.string()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

// Covers the full tool-loop (several sequential LLM calls, one validate_panel
// execution per panel) — no separate execution phase after, unlike
// /api/ai/chart: a dashboard's summary renders straight from the plan (see
// generate-dashboard-modal.tsx), and Create is what actually writes it.
export const maxDuration = 120;

async function* runDashboardGenerate(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiDashboardEvent, void, unknown> {
  yield* planDashboard(body.prompt, body.connections, {
    autoDetectRelations: body.autoDetectRelations ?? false,
    signal,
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
