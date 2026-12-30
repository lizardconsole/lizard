import type { CallToolResult } from "@modelcontextprotocol/server";
import type { AbortOptions } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import { ZodError } from "zod";
import { errorMessage, HttpError } from "@/lib/errors";
import { formatZodError } from "@/lib/zod";

export interface ActionContext extends AbortOptions {
  user: User;
}

interface ErrorResponse {
  error?: string;
}

export function toolError(e: unknown): string {
  if (e instanceof ZodError) return formatZodError(e);
  if (e instanceof HttpError) return (e.response as ErrorResponse).error ?? e.message;
  return errorMessage(e);
}

export async function toToolResult(run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const result = await run();
    return { content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result) }] };
  } catch (e) {
    return { content: [{ type: "text", text: toolError(e) }], isError: true };
  }
}
