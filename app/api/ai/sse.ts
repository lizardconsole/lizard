import { z } from "zod";
import { requireUser, requireAllReadable } from "@/lib/auth/session";
import { logAiError } from "@/lib/logger";
import { errorMessage } from "@/lib/errors";

/**
 * Authenticates the user and parses the request body against the schema,
 * checking that all scope connections are readable.
 */
export async function validateRequest<T extends { connections: string[] }>(
  req: Request,
  schema: z.ZodType<T>,
): Promise<{ user: { id: string }; body: T }> {
  const user = await requireUser();
  const body = schema.parse(await req.json());
  await requireAllReadable(body.connections);
  return { user, body };
}

/**
 * Wraps an async generator stream in a try-catch to log any thrown errors
 * and yield a final error event instead of crashing the stream.
 */
export async function* guardStream<T>(
  stream: AsyncGenerator<T>,
): AsyncGenerator<T | { type: "error"; message: string }> {
  try {
    for await (const event of stream) {
      yield event;
    }
  } catch (e) {
    logAiError(e);
    yield { type: "error", message: errorMessage(e) };
  }
}
