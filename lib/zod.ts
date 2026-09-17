import { z } from "zod";

export function json<Schema extends z.ZodType>(schema: Schema) {
  return z.codec(z.string(), schema, {
    decode: (raw, ctx) => {
      try {
        return JSON.parse(raw);
      } catch {
        ctx.issues.push({ code: "invalid_format", format: "json", input: raw });
        return z.NEVER;
      }
    },
    encode: (value) => JSON.stringify(value),
  });
}

export function isZodArray(field: z.core.$ZodType): boolean {
  let current: unknown = field;
  while (current) {
    if (current instanceof z.ZodArray) return true;
    const unwrap = (current as { unwrap?: unknown }).unwrap;
    if (typeof unwrap !== "function") return false;
    current = (unwrap as () => unknown).call(current);
  }
  return false;
}

export function rawParamsFrom(
  shape: z.ZodRawShape,
  params: URLSearchParams,
): Record<string, string | string[] | undefined> {
  const raw: Record<string, string | string[] | undefined> = {};
  for (const key of Object.keys(shape)) {
    const field = shape[key];
    if (field && isZodArray(field)) {
      const values = params.getAll(key);
      raw[key] = values.length > 0 ? values : undefined;
    } else {
      raw[key] = params.get(key) ?? undefined;
    }
  }
  return raw;
}

export function createSearchParams<Shape extends z.ZodRawShape>(
  shape: Shape,
): (params: URLSearchParams) => z.infer<z.ZodObject<Shape>> {
  const schema = z.object(shape);
  return function getParams(params: URLSearchParams) {
    return schema.parse(rawParamsFrom(shape, params));
  };
}

export function createRequestSearchParams<Shape extends z.ZodRawShape>(
  shape: Shape,
): (req: Request) => z.infer<z.ZodObject<Shape>> {
  const parse = createSearchParams(shape);
  return function getParams(req: Request) {
    return parse(new URL(req.url).searchParams);
  };
}

export function createBody<Shape extends z.ZodRawShape>(
  shape: Shape,
): (req: Request) => Promise<z.infer<z.ZodObject<Shape>>>;
export function createBody<Schema extends z.ZodTypeAny>(schema: Schema): (req: Request) => Promise<z.infer<Schema>>;
export function createBody(schemaOrShape: z.ZodTypeAny | z.ZodRawShape): (req: Request) => Promise<unknown> {
  const schema = schemaOrShape instanceof z.ZodType ? schemaOrShape : z.object(schemaOrShape);
  return async function getBody(req: Request) {
    const raw = await req.json();
    return schema.parse(raw);
  };
}

export function formatZodError(e: z.ZodError): string {
  return e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

export interface TolerantParseResult<Shape extends z.ZodRawShape> {
  values: z.infer<z.ZodObject<Shape>>;
  error: string | null;
}

export function safeParseObject<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
  raw: Record<string, string | string[] | undefined>,
  fallback: z.infer<z.ZodObject<Shape>>,
): TolerantParseResult<Shape> {
  const result = schema.safeParse(raw);
  if (result.success) return { values: result.data, error: null };

  const error = formatZodError(result.error);
  const badKeys = new Set(result.error.issues.map((issue) => String(issue.path[0])));
  const repaired = { ...raw };
  for (const key of badKeys) delete repaired[key];

  const retry = schema.safeParse(repaired);
  return { values: retry.success ? retry.data : fallback, error };
}
