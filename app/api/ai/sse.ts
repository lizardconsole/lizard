import { z } from "zod";
import { requireUser, requireAllReadable } from "@/lib/auth/session";
import { logAiError } from "@/lib/logger";
import { errorMessage } from "@/lib/errors";

interface ValidatedUser {
  id: string;
}

interface ValidatedRequest<T> {
  user: ValidatedUser;
  body: T;
}

export async function validateRequest<T extends { connections: string[] }>(
  req: Request,
  schema: z.ZodType<T>,
): Promise<ValidatedRequest<T>> {
  const user = await requireUser();
  const body = schema.parse(await req.json());
  await requireAllReadable(body.connections);
  return { user, body };
}

export async function* guardStream<T>(stream: AsyncGenerator<T>): AsyncGenerator<T | { type: "error"; message: string }> {
  try {
    for await (const event of stream) {
      yield event;
    }
  } catch (e) {
    logAiError(e);
    yield { type: "error", message: errorMessage(e) };
  }
}
