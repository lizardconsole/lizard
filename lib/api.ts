import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { GuardError } from "@/lib/guard/guard";
import { CrudError, errorMessage } from "@/lib/errors";
import { AuthError } from "@/lib/auth/session";
import { formatZodError } from "@/lib/zod";

export { createRequestSearchParams as createSearchParams, createBody } from "@/lib/zod";

export function ok(data: Promise<unknown>, init?: ResponseInit): Promise<NextResponse>;
export function ok(data: () => Promise<unknown>, init?: ResponseInit): Promise<NextResponse>;
export function ok(data: unknown, init?: ResponseInit): NextResponse;
export function ok(data: unknown, init?: ResponseInit): NextResponse | Promise<NextResponse> {
  if (data instanceof Promise || typeof data === "function") {
    return okAsync(data as Promise<unknown> | (() => Promise<unknown>), init);
  }
  return NextResponse.json(data, init);
}

async function okAsync(
  source: Promise<unknown> | (() => Promise<unknown>),
  init?: ResponseInit,
): Promise<NextResponse> {
  try {
    const data = typeof source === "function" ? await source() : await source;
    return NextResponse.json(data, init);
  } catch (e) {
    return fail(e);
  }
}

export function handler<Args extends unknown[]>(
  fn: (...args: Args) => Promise<unknown>,
): (...args: Args) => Promise<NextResponse> {
  return async (...args: Args) => {
    try {
      const result = await fn(...args);
      return result instanceof NextResponse ? result : NextResponse.json(result);
    } catch (e) {
      return fail(e);
    }
  };
}

export function fail(e: unknown): NextResponse {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof CrudError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof GuardError) return NextResponse.json({ error: e.message, guard: true }, { status: 400 });
  if (e instanceof ZodError) return NextResponse.json({ error: formatZodError(e) }, { status: 400 });
  return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
}

export namespace fail {
  export function closed(message?: string): NextResponse {
    return NextResponse.json({ error: message ?? "Operation cancelled by client" }, { status: 499 });
  }
}
