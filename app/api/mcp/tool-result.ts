import type { CallToolResult } from "@modelcontextprotocol/server";
import type { AbortOptions } from "@/lib/types";
import type { PagedRows } from "@/lib/types/route";
import type { User } from "@/lib/auth/store";
import Papa from "papaparse";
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

interface JSONResultOptions {
  serialize?: "json";
}

interface CSVResultOptions {
  serialize: "csv";
}

type CSVRows = object[] | PagedRows<object>;

function toCSV(result: CSVRows): string {
  if (Array.isArray(result)) return result.length === 0 ? "No results" : Papa.unparse(result, { newline: "\n" });
  const csv = toCSV(result.rows);
  if (result.total <= result.rows.length) return csv;
  return `${csv}\n\nShowing ${result.rows.length} of ${result.total}`;
}

function toJSON(result: unknown): string {
  return typeof result === "string" ? result : JSON.stringify(result);
}

export async function toToolResult(promise: Promise<CSVRows>, options: CSVResultOptions): Promise<CallToolResult>;
export async function toToolResult(promise: Promise<unknown>, options?: JSONResultOptions): Promise<CallToolResult>;
export async function toToolResult(
  promise: Promise<unknown>,
  { serialize = "json" }: JSONResultOptions | CSVResultOptions = {},
): Promise<CallToolResult> {
  try {
    const result = await promise;
    const text = serialize === "csv" ? toCSV(result as CSVRows) : toJSON(result);
    return { content: [{ type: "text", text }] };
  } catch (e) {
    return { content: [{ type: "text", text: toolError(e) }], isError: true };
  }
}
