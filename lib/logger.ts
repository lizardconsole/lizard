import pino from "pino";
import { APICallError } from "ai";

function envFlag(name: string, fallback = false): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return v === "1" || v.toLowerCase() === "true";
}

const pretty = envFlag("LIZARD_LOG_PRETTY", process.env.NODE_ENV !== "production");

export const logger = pino({
  level: process.env.LIZARD_LOG_LEVEL ?? "info",
  base: null,
  ...(pretty
    ? {
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "HH:MM:ss.l", ignore: "pid,hostname" },
        },
      }
    : {}),
});

export const logQueries = envFlag("LIZARD_LOG_QUERIES");
export const logQueryParams = envFlag("LIZARD_LOG_QUERY_PARAMS");
export const slowQueryMs = Number(process.env.LIZARD_SLOW_QUERY_MS ?? 500);

const dbLog = logger.child({ component: "db" });

function oneLine(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

export interface QueryLogContext {
  connection: string;
  engine: string;
  role: string;
}

interface CancellationLike {
  name?: string;
  code?: string;
}

function isCancellation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, code } = error as CancellationLike;
  return name === "QueryCancelledError" || code === "57014" || code === "ER_QUERY_INTERRUPTED";
}

interface QueryLogSuccess {
  rowCount?: number;
}

interface QueryLogFailure {
  error: unknown;
}

export function logQuery(
  ctx: QueryLogContext,
  sql: string,
  params: unknown[] | undefined,
  durationMs: number,
  result: QueryLogSuccess | QueryLogFailure,
): void {
  const failed = "error" in result;
  const cancelled = failed && isCancellation((result as QueryLogFailure).error);
  const slow = durationMs >= slowQueryMs;
  if (!logQueries) {
    if (cancelled) return;
    if (!failed && !slow) return;
  }

  const fields: Record<string, unknown> = {
    ...ctx,
    sql: oneLine(sql),
    durationMs: Math.round(durationMs),
  };
  if (logQueryParams && params?.length) fields.params = params;
  if (!failed) fields.rowCount = (result as QueryLogSuccess).rowCount;

  if (cancelled) {
    dbLog.debug(fields, "query cancelled");
  } else if (failed) {
    const e = (result as QueryLogFailure).error;
    dbLog.error({ ...fields, err: e instanceof Error ? e.message : String(e) }, "query failed");
  } else if (slow) {
    dbLog.warn({ ...fields, slowQueryMs }, "slow query");
  } else {
    dbLog.debug(fields, "query");
  }
}

export function logAcquire(ctx: QueryLogContext, durationMs: number, error?: unknown): void {
  const slow = durationMs >= slowQueryMs;
  if (!error && !slow && !logQueries) return;
  const fields = { ...ctx, durationMs: Math.round(durationMs) };
  if (error) {
    dbLog.error({ ...fields, err: error instanceof Error ? error.message : String(error) }, "connection acquire failed");
  } else if (slow) {
    dbLog.warn(fields, "slow connection acquire");
  } else {
    dbLog.debug(fields, "connection acquired");
  }
}

export function logPoolError(ctx: QueryLogContext, err: unknown): void {
  dbLog.error({ ...ctx, err: err instanceof Error ? err.message : String(err) }, "pool error");
}

export interface BatchLogFields {
  actor?: string;
  total: number;
  cached: number;
  deduped: number;
  connections: number;
  maxLaneSize: number;
  durationMs: number;
}

export function logBatch(fields: BatchLogFields): void {
  const slow = fields.durationMs >= slowQueryMs;
  if (!logQueries && !slow) return;
  const rounded = { ...fields, durationMs: Math.round(fields.durationMs) };
  if (slow) dbLog.warn(rounded, "slow query batch");
  else dbLog.debug(rounded, "query batch");
}

const aiLog = logger.child({ component: "ai" });

export interface AiUsageContext {
  tool: string;
  steps: number;
  skeleton?: string;
}

export interface AiUsage {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  totalTokens: number | undefined;
  cacheReadTokens: number | undefined;
  cacheWriteTokens: number | undefined;
}

export function logAiUsage(ctx: AiUsageContext, usage: AiUsage): void {
  aiLog.info({ ...ctx, ...usage }, "ai usage");
}

export const logAiCalls = envFlag("LIZARD_LOG_AI_CALLS");

export interface AiCallContext {
  tool: string;
  step: number;
}

export function logAiCall(ctx: AiCallContext, input: unknown, output: unknown): void {
  if (!logAiCalls) return;
  aiLog.debug({ ...ctx, input, output }, "ai call");
}

const MAX_LOGGED_BODY = 4000;
function truncate(s: string): string {
  return s.length > MAX_LOGGED_BODY ? `${s.slice(0, MAX_LOGGED_BODY)}… (${s.length} bytes total)` : s;
}

export function logAiError(err: unknown): void {
  if (APICallError.isInstance(err)) {
    aiLog.error(
      {
        err: err.message,
        url: err.url,
        statusCode: err.statusCode,
        responseBody: err.responseBody ? truncate(err.responseBody) : undefined,
        cause: err.cause instanceof Error ? err.cause.message : err.cause,
      },
      "ai request failed",
    );
    return;
  }
  aiLog.error({ err: err instanceof Error ? err.message : String(err) }, "ai request failed");
}
