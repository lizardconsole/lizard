import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/lib/errors";
import { createSearchParams as parseSearchParams, type Infer } from "@/lib/zod";
import { fail } from "@/lib/api";

const QUERY_PARSER = Symbol("queryParser");
const BODY_PARSER = Symbol("bodyParser");
const PARAMS_PARSER = Symbol("paramsParser");

export type RequestParser<T> = ((req: Request) => T) & ({ [QUERY_PARSER]: true } | { [BODY_PARSER]: true });

export type RouteContext<Params extends Record<string, string> = Record<string, string>> = {
  params: Promise<Params>;
};

export type ParamsParser<T> = ((ctx: RouteContext) => Promise<T>) & { [PARAMS_PARSER]: true };

function brandParser<T>(brand: typeof QUERY_PARSER | typeof BODY_PARSER, fn: (req: Request) => T): RequestParser<T> {
  return Object.assign(fn, { [brand]: true as const }) as unknown as RequestParser<T>;
}

function isParamsParser(parser: RequestParser<unknown> | ParamsParser<unknown>): parser is ParamsParser<unknown> {
  return PARAMS_PARSER in parser;
}

export function createSearchParams<Shape extends z.ZodRawShape>(shape: Shape): RequestParser<Infer<Shape>> {
  const parse = parseSearchParams(shape);
  return brandParser(QUERY_PARSER, function getParams(req: Request) {
    return parse(new URL(req.url).searchParams);
  });
}

export function createBody<Schema extends z.ZodType>(schema: Schema): RequestParser<Promise<z.infer<Schema>>> {
  return brandParser(BODY_PARSER, async function getBody(req: Request) {
    const raw = await req.json();
    return schema.parse(raw);
  });
}

export function createParams<Shape extends z.ZodRawShape>(shape: Shape): ParamsParser<Infer<Shape>> {
  const schema = z.object(shape);
  return Object.assign(
    async function getParams(ctx: RouteContext): Promise<Infer<Shape>> {
      return schema.parse(await ctx.params) as Infer<Shape>;
    },
    { [PARAMS_PARSER]: true as const },
  );
}

export function handler<Ctx = RouteContext>(
  fn: (req: Request, ctx: Ctx) => Promise<unknown>,
): (req: Request, ctx: Ctx) => Promise<NextResponse> {
  return async (req, ctx) => {
    try {
      const result = await fn(req, ctx);
      return result instanceof NextResponse ? result : NextResponse.json(result);
    } catch (e) {
      return fail(e);
    }
  };
}

type AnyParser = RequestParser<unknown> | ParamsParser<unknown>;

type UnwrapParser<P> =
  P extends RequestParser<Promise<infer T>> ? T : P extends RequestParser<infer T> ? T : P extends ParamsParser<infer T> ? T : never;

type UnwrapParsers<Parsers extends AnyParser[]> = { [K in keyof Parsers]: UnwrapParser<Parsers[K]> };

export namespace handler {
  export function schema<Parsers extends AnyParser[]>(
    ...parsersAndFn: [...parsers: Parsers, fn: (req: Request, ...data: UnwrapParsers<Parsers>) => Promise<unknown>]
  ): (req: Request, ctx: RouteContext) => Promise<NextResponse> {
    const fn = parsersAndFn[parsersAndFn.length - 1] as (req: Request, ...data: unknown[]) => Promise<unknown>;
    const parsers = parsersAndFn.slice(0, -1) as AnyParser[];
    return handler(async (req: Request, ctx: RouteContext) => {
      const data = await Promise.all(parsers.map((parser) => (isParamsParser(parser) ? parser(ctx) : parser(req))));
      return fn(req, ...data);
    });
  }
}

export function abort(data: unknown, status: number): never {
  throw new HttpError(data, status);
}

function errorBody(data: unknown): unknown {
  return typeof data === "string" ? { error: data } : data;
}

export namespace abort {
  export function badRequest(data: unknown = "Bad request"): never {
    return abort(errorBody(data), 400);
  }
  export function unauthorized(data: unknown = "Unauthorized"): never {
    return abort(errorBody(data), 401);
  }
  export function forbidden(data: unknown = "Forbidden"): never {
    return abort(errorBody(data), 403);
  }
  export function notFound(data: unknown = "Not found"): never {
    return abort(errorBody(data), 404);
  }
  export function conflict(data: unknown = "Conflict"): never {
    return abort(errorBody(data), 409);
  }
  export function closed(message?: string): never {
    return abort(errorBody(message ?? "Operation cancelled by client"), 499);
  }
}
