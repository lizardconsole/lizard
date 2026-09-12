import { z } from "zod";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { requireConnectionAccess } from "@/lib/auth/session";
import { AI_TEMPERATURE_DEFAULT } from "@/config";
import { guardStream } from "../sse";
import { diagnoseConnection } from "./diagnose";

const bodySchema = z.object({
  connectionId: z.string().min(1),
  temperature: z.number().min(0).max(1).default(AI_TEMPERATURE_DEFAULT),
});

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    await requireConnectionAccess(body.connectionId, "write");
    return sse(
      guardStream(
        diagnoseConnection({
          connectionId: body.connectionId,
          temperature: body.temperature,
          signal: req.signal,
        }),
      ),
    );
  } catch (e) {
    return fail(e);
  }
}
