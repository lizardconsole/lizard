import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { GuardError } from "@/lib/guard/guard";
import { CrudError, HttpError, errorMessage } from "@/lib/errors";
import { AuthError } from "@/lib/auth/session";
import { formatZodError } from "@/lib/zod";

export function ok(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function fail(e: unknown): NextResponse {
  if (e instanceof HttpError) return NextResponse.json(e.response, { status: e.status });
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
