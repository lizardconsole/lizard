import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { GuardError } from "@/lib/guard/guard";
import { CrudError } from "@/app/api/data/crud";
import { AuthError } from "@/lib/auth/session";

export function ok(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

// URLSearchParams.get() returns null for a missing key, but zod's
// .optional()/.default() are keyed on undefined, not null — passed through
// raw, a missing param either fails a plain z.string().optional() outright,
// or (for a z.coerce.number() field) coerces null to 0 instead of ever
// reaching .default(). createSearchParams(shape) builds the schema once (at
// module scope, next to the route) and returns a getParams(url) that reads
// every key the shape declares, normalizes null to undefined, and parses —
// so a route defines its query shape once and just calls getParams(url).
export function createSearchParams<Shape extends z.ZodRawShape>(
  shape: Shape,
): (url: URL) => z.infer<z.ZodObject<Shape>> {
  const schema = z.object(shape);
  const keys = Object.keys(shape);
  return function getParams(url: URL) {
    const raw: Record<string, string | undefined> = {};
    for (const key of keys) {
      raw[key] = url.searchParams.get(key) ?? undefined;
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
  const message = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ error: message }, { status: 500 });
}
