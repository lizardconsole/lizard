import { generateText, hasToolCall, stepCountIs, tool, type LanguageModelUsage } from "ai";
import { z } from "zod";
import {
  DOCTOR_PHASES,
  type AiDoctorEvent,
  type ConnectionCatalog,
  type DoctorBatchKind,
  type DoctorPhase,
  type TableInfo,
  type VirtualFk,
} from "@/lib/types";
import {
  LLM_DOCTOR_BATCH_CHAR_BUDGET,
  LLM_DOCTOR_BATCH_TIMEOUT_MS,
  LLM_DOCTOR_CACHE_TTL_SECONDS,
  LLM_DOCTOR_CANDIDATE_TABLES,
  LLM_DOCTOR_CONCURRENCY,
  LLM_DOCTOR_MAX_TAGS_PER_TABLE,
  LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET,
  LLM_DOCTOR_PROBE_TIMEOUT_MS,
  LLM_DOCTOR_TABLE_BATCH,
  LLM_TEMPERATURE_DEFAULT,
  llmSettings,
} from "@/config";
import { cached, hashKey } from "@/lib/cache";
import { requestTimezone } from "@/lib/timezone";
import { Channel } from "@/lib/channel";
import { mapWithConcurrency } from "@/lib/concurrency";
import { errorMessage, isAbortError } from "@/lib/errors";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { dbmlTableKey, tablesToDbml, virtualFkRefs } from "@/lib/introspect/dbml";
import { allTables, batchTables, unlabelledTables, TableIndex, type DoctorBatch } from "@/lib/ai/doctor-batches";
import { DoctorFindings } from "@/lib/ai/doctor-findings";
import { RelationshipVerifier } from "@/lib/ai/relationship-verifier";
import { logAiError, logAiUsage } from "@/lib/logger";
import { getConnection, listTableOverridesForConnection, listVirtualFksForConnection, searchTags } from "@/lib/metadata/store";
import { getAiModel } from "../provider";
import { toolInputObject } from "../agent";
import { LABEL_SYSTEM, RELATIONSHIP_SYSTEM, labelPrompt, relationshipPrompt, type ConnectionReview } from "./prompts";

const labelsSchema = z.object({
  tables: z
    .array(
      z.object({
        schema: z.string(),
        table: z.string(),
        label: z.string(),
        tags: z.array(z.string()).catch([]),
        note: z.string().catch(""),
      }),
    )
    .catch([]),
  connectionNote: z.string().optional(),
});

const relationshipsSchema = z.object({
  relationships: z
    .array(
      z.object({
        fromSchema: z.string(),
        fromTable: z.string(),
        toSchema: z.string(),
        toTable: z.string(),
        pairs: z.array(z.object({ from: z.string(), to: z.string() })).catch([]),
        label: z.string().optional(),
        joinHint: z.string().optional(),
        note: z.string().catch(""),
      }),
    )
    .catch([]),
});

const LABELS_TOOL = "report_labels";
const RELATIONSHIPS_TOOL = "report_relationships";

interface DoctorJob {
  kind: DoctorBatchKind;
  batch: DoctorBatch;
}

export interface DiagnoseOptions {
  connectionId: string;
  phases: DoctorPhase[];
  relabelAll?: boolean;
  fresh?: boolean;
  signal: AbortSignal;
  temperature?: number;
  relationshipSteps: number;
  sampleRows: number;
  minMatchRatio: number;
}

interface ToolOutcome {
  steps: readonly unknown[];
  usage: LanguageModelUsage;
  toolCalls: readonly { toolName: string; input: unknown }[];
}

interface LabelRunResult {
  event: AiDoctorEvent;
  connectionNote: string | null;
  reused: boolean;
}

interface RelationshipRunResult {
  event: AiDoctorEvent;
  reused: boolean;
}

interface ModelCall<T extends z.ZodType> {
  tool: string;
  description: string;
  schema: T;
  system: string;
  prompt: string;
  temperature: number;
  maxSteps: number;
}

interface Answer<T> {
  value: T;
  reused: boolean;
}

function answerKey(call: ModelCall<z.ZodType>): string[] {
  return [
    "ai-doctor",
    hashKey(
      llmSettings?.provider,
      llmSettings?.api,
      llmSettings?.model,
      llmSettings?.baseURL,
      call.tool,
      call.system,
      call.prompt,
      call.temperature,
      call.maxSteps,
    ),
  ];
}

async function ask<T extends z.ZodType>(call: ModelCall<T>, signal: AbortSignal, fresh: boolean): Promise<Answer<z.output<T>>> {
  const key = answerKey(call);
  const options = { ttl: LLM_DOCTOR_CACHE_TTL_SECONDS };
  let reused = true;
  async function askModel(): Promise<z.output<T>> {
    reused = false;
    const result = await generateText({
      model: getAiModel(),
      abortSignal: signal,
      temperature: call.temperature,
      system: call.system,
      prompt: call.prompt,
      tools: { [call.tool]: tool({ description: call.description, inputSchema: call.schema }) },
      stopWhen: [hasToolCall(call.tool), stepCountIs(call.maxSteps)],
    });
    return payload(result, call.tool, call.schema);
  }
  const value = fresh ? await cached.revalidate(key, askModel, options) : await cached(key, askModel, options);
  const checked = call.schema.safeParse(value);
  if (checked.success) return { value: checked.data, reused };
  return { value: await cached.revalidate(key, askModel, options), reused: false };
}

function payload<T extends z.ZodType>(result: ToolOutcome, name: string, schema: T): z.output<T> {
  logAiUsage(
    { tool: name, steps: result.steps.length },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      cacheReadTokens: result.usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: result.usage.inputTokenDetails?.cacheWriteTokens,
    },
  );
  const call = result.toolCalls.find((c) => c.toolName === name);
  if (!call) throw new Error(`The model called no ${name} for this batch.`);
  return schema.parse(toolInputObject(call.input, name));
}

async function labelNotes(connectionId: string): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
  for (const o of await listTableOverridesForConnection(connectionId)) {
    const bits = [o.label ? `label: "${o.label}"` : null, o.tags.length ? `tags: ${o.tags.join(", ")}` : null].filter(Boolean).join(" — ");
    if (bits) notes.set(dbmlTableKey(o.schema, o.table), bits);
  }
  return notes;
}

async function runLabels(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  notes: Map<string, string>,
  knownTags: string[],
  review: ConnectionReview,
  signal: AbortSignal,
  opts: DiagnoseOptions,
): Promise<LabelRunResult> {
  const { value: raw, reused } = await ask(
    {
      tool: LABELS_TOOL,
      description: "Report a label, tags and a note for every table.",
      schema: labelsSchema,
      system: LABEL_SYSTEM,
      prompt: labelPrompt(conn, { dbml: tablesToDbml(batch.tables, notes), knownTags, review }),
      temperature: opts.temperature ?? LLM_TEMPERATURE_DEFAULT,
      maxSteps: 2,
    },
    signal,
    opts.fresh ?? false,
  );
  return {
    event: { type: "tables", id: batch.id, tables: review === "only" ? [] : findings.acceptTables(raw.tables) },
    connectionNote: review === "skip" ? null : (raw.connectionNote ?? null),
    reused,
  };
}

async function runRelationships(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  index: TableIndex,
  tableNotes: Map<string, string>,
  virtualFks: VirtualFk[],
  verifier: RelationshipVerifier,
  channel: Channel<AiDoctorEvent>,
  signal: AbortSignal,
  opts: DiagnoseOptions,
): Promise<RelationshipRunResult> {
  const scope = index.relationshipScope(batch.tables, {
    charBudget: LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET,
    perColumn: LLM_DOCTOR_CANDIDATE_TABLES,
  });
  const inScope = new Set(scope.map((t) => dbmlTableKey(t.schema, t.name)));
  const existing = virtualFkRefs(
    virtualFks.filter((v) => inScope.has(dbmlTableKey(v.fromSchema, v.fromTable)) || inScope.has(dbmlTableKey(v.toSchema, v.toTable))),
    { resolveConnectionName: () => conn.connectionName, inScope: () => true },
  );
  const dbml = [tablesToDbml(scope, tableNotes), existing].filter(Boolean).join("\n\n");
  const sources = batch.tables.map((t) => dbmlTableKey(t.schema, t.name));
  const { value: raw, reused } = await ask(
    {
      tool: RELATIONSHIPS_TOOL,
      description: "Report the undeclared relationships found, or none.",
      schema: relationshipsSchema,
      system: RELATIONSHIP_SYSTEM,
      prompt: relationshipPrompt(conn, dbml, sources),
      temperature: opts.temperature ?? LLM_TEMPERATURE_DEFAULT,
      maxSteps: opts.relationshipSteps,
    },
    signal,
    opts.fresh ?? false,
  );
  const candidates = findings.acceptRelationships(
    raw.relationships.map((r) => ({ ...r, label: r.label ?? null, joinHint: r.joinHint ?? null })),
  );

  const { verified, rejected, warnings } = await verifier.verify(candidates);
  for (const message of warnings) channel.push({ type: "batch_error", id: batch.id, kind: "relationships", message });
  if (rejected.length > 0) {
    channel.push({ type: "rejected", id: batch.id, count: rejected.length, minMatchRatio: opts.minMatchRatio });
  }

  return { event: { type: "relationships", id: batch.id, relationships: verified }, reused };
}

function isBatchTimeout(e: unknown, timeout: AbortSignal): boolean {
  if (!timeout.aborted) return false;
  if (e === timeout.reason || isAbortError(e)) return true;
  return e instanceof Error && e.name === "TimeoutError";
}

function batchFailure(e: unknown, timeout: AbortSignal): string {
  if (isBatchTimeout(e, timeout))
    return `Timed out after ${Math.round(LLM_DOCTOR_BATCH_TIMEOUT_MS / 1000)}s — run again to retry just this batch.`;
  return errorMessage(e);
}

export async function* diagnoseConnection(opts: DiagnoseOptions): AsyncGenerator<AiDoctorEvent> {
  const conn = await getConnection(opts.connectionId);
  if (!conn) throw new Error("Connection not found");
  if (conn.disabled) throw new Error(`"${conn.name}" is disabled — enable it before running the doctor.`);

  const introspected = await getConnectionCatalog(conn);
  if (introspected.error) throw new Error(`Couldn't read the schema for ${conn.name}: ${introspected.error}`);
  const catalog: ConnectionCatalog = { ...introspected, description: conn.description, tags: conn.tags };

  const tables: TableInfo[] = allTables(catalog).filter((t) => t.columns.length > 0);
  const overrides = await listTableOverridesForConnection(conn.id);
  const phases = opts.phases.length ? opts.phases : DOCTOR_PHASES;
  const labelTargets = opts.relabelAll ? tables : unlabelledTables(tables, overrides, conn.id);

  function pack(list: TableInfo[]): DoctorBatch[] {
    return batchTables(list, LLM_DOCTOR_TABLE_BATCH, LLM_DOCTOR_BATCH_CHAR_BUDGET);
  }
  const labelBatches = phases.includes("labels") ? pack(labelTargets) : [];
  const relationshipBatches = phases.includes("relationships") ? pack(tables) : [];
  const reviewBatch = phases.includes("labels") && labelBatches.length === 0 ? pack(tables)[0] : undefined;
  const labelJobs = reviewBatch ? [reviewBatch] : labelBatches;

  yield {
    type: "scope",
    scope: {
      schemas: catalog.schemas.map((s) => s.name),
      tables: tables.length,
      labelTargets: labelTargets.length,
      labelBatches: labelJobs.length,
      relationshipBatches: relationshipBatches.length,
      phases,
    },
  };
  for (const phase of phases) {
    const empty = phase === "labels" ? labelJobs.length === 0 : relationshipBatches.length === 0;
    if (empty) yield { type: "phase_done", phase };
  }
  if (labelJobs.length === 0 && relationshipBatches.length === 0) return;

  const index = new TableIndex(tables);
  const virtualFks = await listVirtualFksForConnection(conn.id);
  const findings = new DoctorFindings(index, {
    connectionId: conn.id,
    overrides,
    virtualFks,
    maxTagsPerTable: LLM_DOCTOR_MAX_TAGS_PER_TABLE,
  });
  const tableNotes = await labelNotes(conn.id);
  const knownTags = await searchTags();
  const verifier = new RelationshipVerifier(conn, {
    sampleRows: opts.sampleRows,
    minMatchRatio: opts.minMatchRatio,
    concurrency: LLM_DOCTOR_CONCURRENCY,
    timeoutMs: LLM_DOCTOR_PROBE_TIMEOUT_MS,
    timezone: await requestTimezone(),
    signal: opts.signal,
  });
  const firstLabelBatchId = labelJobs[0]?.id;
  const reviewFor = (batch: DoctorBatch): ConnectionReview => {
    if (batch.id !== firstLabelBatchId) return "skip";
    return reviewBatch ? "only" : "with-labels";
  };

  const jobs: DoctorJob[] = [
    ...labelJobs.map((batch) => ({ kind: "labels" as const, batch })),
    ...relationshipBatches.map((batch) => ({ kind: "relationships" as const, batch })),
  ];
  const remaining = new Map<DoctorPhase, number>([
    ["labels", labelJobs.length],
    ["relationships", relationshipBatches.length],
  ]);

  const channel = new Channel<AiDoctorEvent>();
  const run = mapWithConcurrency(jobs, LLM_DOCTOR_CONCURRENCY, async ({ kind, batch }) => {
    if (opts.signal.aborted) return;
    channel.push({
      type: "batch_start",
      id: batch.id,
      kind,
      tables: batch.tables.map((t) => dbmlTableKey(t.schema, t.name)),
    });
    const timeout = AbortSignal.timeout(LLM_DOCTOR_BATCH_TIMEOUT_MS);
    const signal = AbortSignal.any([opts.signal, timeout]);
    try {
      if (kind === "labels") {
        const result = await runLabels(catalog, batch, findings, tableNotes, knownTags, reviewFor(batch), signal, opts);
        channel.push(result.event);
        if (result.connectionNote) channel.push({ type: "connection_note", note: result.connectionNote });
        if (result.reused) channel.push({ type: "batch_reused", id: batch.id, kind });
      } else {
        const result = await runRelationships(catalog, batch, findings, index, tableNotes, virtualFks, verifier, channel, signal, opts);
        channel.push(result.event);
        if (result.reused) channel.push({ type: "batch_reused", id: batch.id, kind });
      }
    } catch (e) {
      if (opts.signal.aborted) throw e;
      logAiError(e);
      channel.push({ type: "batch_error", id: batch.id, kind, message: batchFailure(e, timeout) });
    }
    const left = (remaining.get(kind) ?? 1) - 1;
    remaining.set(kind, left);
    if (left === 0) channel.push({ type: "phase_done", phase: kind });
  }).finally(() => channel.end());
  run.catch(() => {});

  for await (const event of channel) yield event;
  await run;
}
