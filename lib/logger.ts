// Structured logging (pino). Server-only — never import from a client
// component. Configuration is entirely env-driven so query tracing can be
// switched on in a running deployment without a code change:
//
//   LIZARD_LOG_LEVEL       fatal|error|warn|info|debug|trace   (default: info)
//   LIZARD_LOG_QUERIES     true → log every SQL statement it executes
//   LIZARD_LOG_QUERY_PARAMS true → include bound parameter values
//   LIZARD_SLOW_QUERY_MS   warn on any query slower than this (default: 500)
//   LIZARD_LOG_PRETTY      true → human-readable output instead of JSON lines
//   LIZARD_LOG_AI_CALLS    true → log every LLM call's full input/output
//
// Bound parameters are withheld by default: they are row values, which for
// this app means customer data. Turning LIZARD_LOG_QUERY_PARAMS on writes them
// to your logs — do that deliberately, in development. Same reasoning for
// LIZARD_LOG_AI_CALLS: the schema skeleton and tool results it logs can
// include table/column comments and sniffed enum values from real rows.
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
  base: undefined, // drop pid/hostname noise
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

// Collapse whitespace so a multi-line template literal reads as one log line.
function oneLine(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

export interface QueryLogContext {
  connection: string;
  engine: string;
  role: string;
}

/**
 * Record one executed statement. Always emits when it was slow (that is the
 * signal you actually want in production) or when it failed; otherwise only
 * under LIZARD_LOG_QUERIES.
 */
// A cancelled statement is an expected outcome, not a failure: an abandoned
// request cancels its own query, and the per-keystroke typeahead pickers do it
// constantly. Logging each at error level — and a slow one at warn — would bury
// real failures under traffic that means "the user kept typing". Matched by
// name/code rather than instanceof, so this module stays free of any import
// from the pool layer that imports it.
function isCancellation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, code } = error as { name?: string; code?: string };
  return (
    name === "QueryCancelledError" || // our own pre-abort throw
    code === "57014" || // postgres query_canceled
    code === "ER_QUERY_INTERRUPTED" // mysql KILL QUERY
  );
}

export function logQuery(
  ctx: QueryLogContext,
  sql: string,
  params: unknown[] | undefined,
  durationMs: number,
  result: { rowCount?: number } | { error: unknown },
): void {
  const failed = "error" in result;
  const cancelled = failed && isCancellation((result as { error: unknown }).error);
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
  if (!failed) fields.rowCount = (result as { rowCount?: number }).rowCount;

  if (cancelled) {
    dbLog.debug(fields, "query cancelled");
  } else if (failed) {
    const e = (result as { error: unknown }).error;
    dbLog.error({ ...fields, err: e instanceof Error ? e.message : String(e) }, "query failed");
  } else if (slow) {
    // A slow query is usually a non-sargable predicate — a cast or function
    // wrapped around an indexed column stops the planner using its index.
    dbLog.warn({ ...fields, slowQueryMs }, "slow query");
  } else {
    dbLog.debug(fields, "query");
  }
}

/**
 * Record one pool.getConnection()/pool.connect() call — the step before a
 * query even starts. Always emits on failure/timeout or when slow; otherwise
 * only under LIZARD_LOG_QUERIES. This is the thing that was previously
 * invisible: a stuck connection hangs here, before logQuery's timer starts.
 */
export function logAcquire(ctx: QueryLogContext, durationMs: number, error?: unknown): void {
  const slow = durationMs >= slowQueryMs;
  // Same early-return shape as logQuery above: skip the field-object
  // allocation entirely on the (overwhelmingly common) fast, successful,
  // non-verbose path instead of building it and then not using it.
  if (!error && !slow && !logQueries) return;
  const fields = { ...ctx, durationMs: Math.round(durationMs) };
  if (error) {
    dbLog.error(
      { ...fields, err: error instanceof Error ? error.message : String(error) },
      "connection acquire failed",
    );
  } else if (slow) {
    dbLog.warn(fields, "slow connection acquire");
  } else {
    dbLog.debug(fields, "connection acquired");
  }
}

/** Record an out-of-band error emitted by a pool itself (e.g. a dead backend connection getting evicted). */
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
  tool: string; // the terminal tool called (submit_plan / submit_chart_plan) — identifies which kind of plan this was
  steps: number; // LLM round-trips in the tool loop (schema exploration + the final plan call)
  skeleton?: string; // which schema-detail tier the scope fit into (app/api/ai/skeleton.ts)
}

export interface AiUsage {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  totalTokens: number | undefined;
  // Prompt-cache accounting. Together with `steps` these are the numbers
  // that explain a slow planning run: a high step count means the model
  // kept exploring instead of answering, while cacheReadTokens near zero
  // across a multi-step run means the cache breakpoints aren't landing and
  // every step is reprocessing the whole schema skeleton from scratch.
  cacheReadTokens?: number | undefined;
  cacheWriteTokens?: number | undefined;
}

/** Record token usage for one planning-agent run, aggregated across its whole tool loop. Always on — this is cost visibility, not query tracing. */
export function logAiUsage(ctx: AiUsageContext, usage: AiUsage): void {
  aiLog.info({ ...ctx, ...usage }, "ai usage");
}

export const logAiCalls = envFlag("LIZARD_LOG_AI_CALLS");

export interface AiCallContext {
  tool: string; // the terminal tool this run is working toward (submit_plan / submit_chart_plan)
  step: number; // zero-based step index — one entry per actual LLM round trip in the tool loop
}

/**
 * Record one step's full request/response messages — the system prompt,
 * schema skeleton, tool calls/results, and the model's generated text —
 * gated behind LIZARD_LOG_AI_CALLS since it's substantially more (and more
 * sensitive) than the always-on token counts from logAiUsage above.
 */
export function logAiCall(ctx: AiCallContext, input: unknown, output: unknown): void {
  if (!logAiCalls) return;
  aiLog.debug({ ...ctx, input, output }, "ai call");
}

// Gateway bodies can carry long base64 thought-signature blobs (Gemini, via
// the OpenAI-compatible proxy) — cap what lands in logs so one bad response
// doesn't dwarf everything around it while still keeping enough to diagnose.
const MAX_LOGGED_BODY = 4000;
function truncate(s: string): string {
  return s.length > MAX_LOGGED_BODY ? `${s.slice(0, MAX_LOGGED_BODY)}… (${s.length} bytes total)` : s;
}

/**
 * Record an AI request/execution failure. This is the only place these
 * surface server-side: aiSseRoute (app/api/ai/sse.ts) turns them into a
 * stream `error` event for the client instead of an HTTP error status, so
 * without this they'd never reach the console or logs at all.
 *
 * When the failure is an APICallError (any non-2xx or schema-mismatched
 * response from the model provider/gateway), this also logs the request URL,
 * status code, and the raw response body — "Invalid JSON response" alone
 * just means the body didn't match the expected shape, and the body is the
 * only thing that says which field and why.
 */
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
