import { ZodError } from "zod";
import { errorMessage, HttpError } from "@/lib/errors";
import { formatZodError } from "@/lib/zod";

interface ErrorResponse {
  error?: string;
}

export function toolError(e: unknown): string {
  if (e instanceof ZodError) return formatZodError(e);
  if (e instanceof HttpError) return (e.response as ErrorResponse).error ?? e.message;
  return errorMessage(e);
}
