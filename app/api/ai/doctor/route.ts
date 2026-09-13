import { z } from "zod";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { requireConnectionAccess } from "@/lib/auth/session";
import { DOCTOR_PHASES, type DoctorPhase } from "@/lib/types";
import { AI_TEMPERATURE_DEFAULT } from "@/config";
import { guardStream } from "../sse";
import { diagnoseConnection } from "./diagnose";

const bodySchema = z.object({
  connectionId: z.string().min(1),
  phases: z.array(z.enum(DOCTOR_PHASES as [DoctorPhase, ...DoctorPhase[]])).default(DOCTOR_PHASES),
  relabelAll: z.boolean().default(false),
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
          phases: body.phases,
          relabelAll: body.relabelAll,
          temperature: body.temperature,
          signal: req.signal,
        }),
      ),
    );
  } catch (e) {
    return fail(e);
  }
}
