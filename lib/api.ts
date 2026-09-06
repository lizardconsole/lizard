import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { GuardError } from "@/lib/guard/guard";
import { CrudError, errorMessage } from "@/lib/errors";
import { AuthError } from "@/lib/auth/session";

export function ok(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

function isArraySchema(field: unknown): boolean {
  let current: unknown = field;
  while (current) {
    if (current instanceof z.ZodArray) return true;
    if (typeof (current as { unwrap?: unknown }).unwrap !== "function") return false;
    current = (current as { unwrap: () => unknown }).unwrap();
  }
  return false;
}

export function createSearchParams<Shape extends z.ZodRawShape>(
  shape: Shape,
): (url: URL) => z.infer<z.ZodObject<Shape>> {
  const schema = z.object(shape);
  const fields = Object.entries(shape).map(([key, field]) => [key, isArraySchema(field)] as const);
  return function getParams(url: URL) {
    const raw: Record<string, string | string[] | undefined> = {};
    for (const [key, isArray] of fields) {
      if (isArray) {
        const values = url.searchParams.getAll(key);
        raw[key] = values.length > 0 ? values : undefined;
      } else {
        raw[key] = url.searchParams.get(key) ?? undefined;
      }
    }
    return schema.parse(raw);
  };
}

// One "path: message" line per issue — e.g. "connectionId: Required".
function formatZodError(e: ZodError): string {
  return e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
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
