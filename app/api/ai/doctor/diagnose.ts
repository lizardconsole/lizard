import { parsePartialJson, stepCountIs, streamText, tool, type LanguageModelUsage } from "ai";
import { z } from "zod";
import {
  DOCTOR_PHASES,
  type AiDoctorEvent,
  type ConnectionCatalog,
  type DoctorBatchKind,
  type DoctorPhase,
  type DoctorRelationshipFinding,
  type SchemaTable,
  type VirtualFk,
} from "@/lib/types";
import {
  LLM_DOCTOR_BATCH_CHAR_BUDGET,
  LLM_DOCTOR_BATCH_TIMEOUT,
  LLM_DOCTOR_CACHE_TTL,
  LLM_DOCTOR_CANDIDATE_TABLES,
  LLM_DOCTOR_CONCURRENCY,
  LLM_DOCTOR_MAX_TAGS_PER_TABLE,
  LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET,
  LLM_DOCTOR_PROBE_TIMEOUT,
  LLM_DOCTOR_TABLE_BATCH_SIZE,
  LLM_DEFAULT_TEMPERATURE,
  llmSettings,
} from "@/config";
import { hashKey } from "@tanstack/react-query";
import { cached } from "@/lib/cache";
import { sha256 } from "@/lib/hash";
import { optional } from "@/lib/zod";
import { requestTimezone } from "@/lib/timezone";
import { Channel } from "@/lib/channel";
import { mapWithConcurrency } from "@/lib/concurrency";
import { errorMessage, isAbortError } from "@/lib/errors";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { withAnnotations, withDescriptions } from "@/lib/introspect/descriptions";
import { tablesToDBML, virtualFkRefs } from "@/lib/introspect/dbml";
import { qualifiedName } from "@/lib/utils";
import { batchTables, undescribedTables, unlabelledTables, TableIndex, type DoctorBatch } from "@/lib/ai/doctor-batches";
import { schemaTables } from "@/lib/introspect/catalog-index";
import { DoctorFindings, type RawRelationshipFinding } from "@/lib/ai/doctor-findings";
import { RelationshipVerifier } from "@/lib/ai/relationship-verifier";
import { logAiError, logAiUsage } from "@/lib/logger";
import { getConnection, listTableOverridesForConnection, listVirtualFksForConnection } from "@/lib/metadata/store";
import { searchTags } from "@/lib/metadata/tags";
import { getAiModel } from "../provider";
import { guidedToolInput, toolInputObject } from "../agent";
import {
  DESCRIPTION_SYSTEM,
  LABEL_SYSTEM,
  RELATIONSHIP_SYSTEM,
  descriptionPrompt,
  labelPrompt,
  relationshipPrompt,
  type ConnectionReview,
} from "./prompts";

const tableItemSchema = z.object({
  schema: optional(z.string()),
  table: z.string(),
  label: z.string(),
  tags: z.array(z.string()).catch([]),
  note: optional(z.string()),
});

const labelsSchema = z.object({
  tables: z.array(tableItemSchema),
  connectionNote: optional(z.string()),
});

const descriptionItemSchema = z.object({
  schema: optional(z.string()),
  table: z.string(),
  note: optional(z.string()),
  columns: z.array(z.object({ column: z.string(), help: z.string() })).catch([]),
});

const descriptionsSchema = z.object({
  tables: z.array(descriptionItemSchema),
});

const relationshipItemSchema = z.object({
  fromSchema: optional(z.string()),
  fromTable: z.string(),
  toSchema: optional(z.string()),
  toTable: z.string(),
  pairs: z.array(z.object({ from: z.string(), to: z.string() })),
  label: optional(z.string()),
  joinHint: optional(z.string()),
  note: optional(z.string()),
});

const relationshipsSchema = z.object({
  relationships: z.array(relationshipItemSchema),
});

const LABELS_TOOL = "report_labels";
const DESCRIPTIONS_TOOL = "report_descriptions";
const RELATIONSHIPS_TOOL = "report_relationships";
const ANSWER_FORMAT_VERSION = 2;
const DESCRIPTION_BATCH_SHARE = 1 / 3;

interface DoctorJob {
  kind: DoctorBatchKind;
  batch: DoctorBatch;
}

export interface DiagnoseOptions {
  connectionId: string;
  phases: DoctorPhase[];
  relabelAll?: boolean;
  describeAll?: boolean;
  fresh?: boolean;
  signal: AbortSignal;
  temperature?: number;
  sampleRows: number;
  minMatchRatio: number;
}

interface ToolOutcome {
  steps: readonly unknown[];
  usage: LanguageModelUsage;
  toolCalls: readonly { toolName: string; input: unknown }[];
}

interface ModelCall {
  tool: string;
  description: string;
  schema: z.ZodType;
  system: string;
  prompt: string;
  temperature: number;
}

interface Answer {
  value: Record<string, unknown>;
  reused: boolean;
}

interface ParsedItems<T> {
  items: T[];
  malformed: number;
}

type PartialAnswerHandler = (value: Record<string, unknown>) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseItems<T extends z.ZodType>(raw: unknown, schema: T): ParsedItems<z.output<T>> {
  const items: z.output<T>[] = [];
  let malformed = 0;
  for (const entry of Array.isArray(raw) ? raw : []) {
    const parsed = schema.safeParse(entry);
    if (parsed.success) items.push(parsed.data);
    else malformed += 1;
  }
  return { items, malformed };
}

function answerKey(call: ModelCall): string[] {
  const request = hashKey([
    ANSWER_FORMAT_VERSION,
    llmSettings?.provider,
    llmSettings?.api,
    llmSettings?.model,
    llmSettings?.baseURL,
    call.tool,
    call.system,
    call.prompt,
    call.temperature,
  ]);
  return ["ai-doctor", sha256(request)];
}

async function ask(call: ModelCall, signal: AbortSignal, fresh: boolean, onPartial?: PartialAnswerHandler): Promise<Answer> {
  const key = answerKey(call);
  const options = { ttl: LLM_DOCTOR_CACHE_TTL };
  let reused = true;
  async function askModel(): Promise<Record<string, unknown>> {
    reused = false;
    return streamAnswer(call, signal, onPartial);
  }
  const value = fresh ? await cached.revalidate<unknown>(key, askModel, options) : await cached<unknown>(key, askModel, options);
  if (isRecord(value)) return { value, reused };
  return { value: await cached.revalidate(key, askModel, options), reused: false };
}

async function streamAnswer(call: ModelCall, signal: AbortSignal, onPartial?: PartialAnswerHandler): Promise<Record<string, unknown>> {
  const result = streamText({
    model: getAiModel(),
    abortSignal: signal,
    temperature: call.temperature,
    system: call.system,
    prompt: call.prompt,
    tools: { [call.tool]: tool({ description: call.description, inputSchema: guidedToolInput(call.schema) }) },
    toolChoice: { type: "tool", toolName: call.tool },
    stopWhen: stepCountIs(1),
  });
  let input = "";
  for await (const part of result.fullStream) {
    if (part.type === "error") throw part.error;
    if (part.type !== "tool-input-delta" || !onPartial) continue;
    input += part.delta;
    const { value } = await parsePartialJson(input);
    if (isRecord(value)) onPartial(value);
  }
  signal.throwIfAborted();
  return payload({ steps: await result.steps, usage: await result.usage, toolCalls: await result.toolCalls }, call.tool);
}

function payload(result: ToolOutcome, name: string): Record<string, unknown> {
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
  return toolInputObject(call.input, name);
}

function droppedWarning(malformed: number, unresolved: number, what: string): string | null {
  const reasons = [
    malformed > 0 ? `${malformed} malformed` : null,
    unresolved > 0 ? `${unresolved} naming a table or column that doesn't exist` : null,
  ].filter(Boolean);
  return reasons.length > 0 ? `Dropped ${malformed + unresolved} proposed ${what}: ${reasons.join(", ")}.` : null;
}

function readableTables(conn: ConnectionCatalog): SchemaTable[] {
  return schemaTables(conn).filter((t) => t.columns.length > 0);
}

async function runLabels(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  knownTags: string[],
  review: ConnectionReview,
  channel: Channel<AiDoctorEvent>,
  signal: AbortSignal,
  opts: DiagnoseOptions,
): Promise<boolean> {
  const { value: raw, reused } = await ask(
    {
      tool: LABELS_TOOL,
      description: "Report a label, tags and a note for every table.",
      schema: labelsSchema,
      system: LABEL_SYSTEM,
      prompt: labelPrompt(conn, { dbml: tablesToDBML(batch.tables), knownTags, review }),
      temperature: opts.temperature ?? LLM_DEFAULT_TEMPERATURE,
    },
    signal,
    opts.fresh ?? false,
  );
  const { items, malformed } = parseItems(raw.tables, tableItemSchema);
  const tables = review === "only" ? [] : findings.acceptTables(items.map((t) => ({ ...t, schema: t.schema ?? null, note: t.note ?? "" })));
  channel.push({ type: "tables", id: batch.id, tables });
  const note = typeof raw.connectionNote === "string" ? raw.connectionNote.trim() : "";
  if (review !== "skip" && note) channel.push({ type: "connection_note", note });
  const warning = droppedWarning(malformed, 0, "labels");
  if (warning) channel.push({ type: "warning", id: batch.id, kind: "labels", message: warning });
  return reused;
}

async function runDescriptions(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  channel: Channel<AiDoctorEvent>,
  signal: AbortSignal,
  opts: DiagnoseOptions,
): Promise<boolean> {
  const { value: raw, reused } = await ask(
    {
      tool: DESCRIPTIONS_TOOL,
      description: "Report what every table holds and what its unclear columns mean.",
      schema: descriptionsSchema,
      system: DESCRIPTION_SYSTEM,
      prompt: descriptionPrompt(conn, tablesToDBML(batch.tables)),
      temperature: opts.temperature ?? LLM_DEFAULT_TEMPERATURE,
    },
    signal,
    opts.fresh ?? false,
  );
  const { items, malformed } = parseItems(raw.tables, descriptionItemSchema);
  const descriptions = findings.acceptDescriptions(items.map((t) => ({ ...t, schema: t.schema ?? null, note: t.note ?? "" })));
  channel.push({ type: "descriptions", id: batch.id, descriptions });
  const warning = droppedWarning(malformed, 0, "descriptions");
  if (warning) channel.push({ type: "warning", id: batch.id, kind: "descriptions", message: warning });
  return reused;
}

async function runRelationships(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  index: TableIndex,
  virtualFks: VirtualFk[],
  verifier: RelationshipVerifier,
  channel: Channel<AiDoctorEvent>,
  signal: AbortSignal,
  opts: DiagnoseOptions,
): Promise<boolean> {
  const scope = index.relationshipScope(batch.tables, {
    charBudget: LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET,
    perColumn: LLM_DOCTOR_CANDIDATE_TABLES,
  });
  const inScope = new Set(scope.map((t) => qualifiedName(t.schema, t.name)));
  const existing = virtualFkRefs(
    virtualFks.filter((v) => inScope.has(qualifiedName(v.fromSchema, v.fromTable)) || inScope.has(qualifiedName(v.toSchema, v.toTable))),
    { resolveConnectionName: () => conn.connectionName, inScope: () => true },
  );
  const dbml = [tablesToDBML(scope), existing].filter(Boolean).join("\n\n");
  const sources = batch.tables.map((t) => qualifiedName(t.schema, t.name));

  let handled = 0;
  let malformed = 0;
  let unresolved = 0;
  const verifying: Promise<void>[] = [];
  using checks = verifier.batch(signal);

  async function verifyAndSend(candidate: DoctorRelationshipFinding): Promise<void> {
    const { verified, rejected, warnings } = await checks.verify(candidate);
    for (const message of warnings) channel.push({ type: "warning", id: batch.id, kind: "relationships", message });
    if (verified.length > 0) channel.push({ type: "relationships", id: batch.id, relationships: verified });
    if (rejected.length > 0) {
      channel.push({ type: "rejected", id: batch.id, count: rejected.length, minMatchRatio: opts.minMatchRatio });
    }
  }

  function take(list: unknown, complete: boolean): void {
    const entries = Array.isArray(list) ? list : [];
    const end = complete ? entries.length : entries.length - 1;
    const proposals: RawRelationshipFinding[] = [];
    for (; handled < end; handled += 1) {
      const parsed = relationshipItemSchema.safeParse(entries[handled]);
      if (!parsed.success) {
        malformed += 1;
        continue;
      }
      const proposal = {
        ...parsed.data,
        fromSchema: parsed.data.fromSchema ?? null,
        toSchema: parsed.data.toSchema ?? null,
        label: parsed.data.label ?? null,
        joinHint: parsed.data.joinHint ?? null,
        note: parsed.data.note ?? "",
      };
      if (findings.unresolved(proposal)) {
        unresolved += 1;
        continue;
      }
      proposals.push(proposal);
    }
    for (const candidate of findings.acceptRelationships(proposals)) verifying.push(verifyAndSend(candidate));
  }

  try {
    const { value, reused } = await ask(
      {
        tool: RELATIONSHIPS_TOOL,
        description: "Report the undeclared relationships found, or none.",
        schema: relationshipsSchema,
        system: RELATIONSHIP_SYSTEM,
        prompt: relationshipPrompt(conn, dbml, sources),
        temperature: opts.temperature ?? LLM_DEFAULT_TEMPERATURE,
      },
      signal,
      opts.fresh ?? false,
      (partial) => take(partial.relationships, false),
    );
    take(value.relationships, true);
    return reused;
  } finally {
    await Promise.all(verifying);
    const warning = droppedWarning(malformed, unresolved, "relationships");
    if (warning) channel.push({ type: "warning", id: batch.id, kind: "relationships", message: warning });
  }
}

function isBatchTimeout(e: unknown, timeout: AbortSignal): boolean {
  if (!timeout.aborted) return false;
  if (e === timeout.reason || isAbortError(e)) return true;
  return e instanceof Error && e.name === "TimeoutError";
}

function batchFailure(e: unknown, timeout: AbortSignal): string {
  if (isBatchTimeout(e, timeout))
    return `Timed out after ${Math.round(LLM_DOCTOR_BATCH_TIMEOUT / 1000)}s — run again to retry just this batch.`;
  return errorMessage(e);
}

export async function* diagnoseConnection(opts: DiagnoseOptions): AsyncGenerator<AiDoctorEvent> {
  const conn = await getConnection(opts.connectionId);
  if (!conn) throw new Error("Connection not found");
  if (conn.disabled) throw new Error(`"${conn.name}" is disabled — enable it before running the doctor.`);

  const introspected = await getConnectionCatalog(conn);
  if (introspected.error) throw new Error(`Couldn't read the schema for ${conn.name}: ${introspected.error}`);
  const [described, annotated] = await Promise.all([withDescriptions(introspected), withAnnotations(introspected)]);
  const catalog: ConnectionCatalog = { ...annotated, description: conn.description, tags: conn.tags };

  const tables = readableTables(catalog);
  const describedTables = readableTables(described);
  const undescribed = new Set(undescribedTables(describedTables).map((t) => qualifiedName(t.schema, t.name)));
  const overrides = await listTableOverridesForConnection(conn.id);
  const phases = opts.phases.length ? opts.phases : DOCTOR_PHASES;
  const labelTargets = opts.relabelAll ? tables : unlabelledTables(tables, overrides, conn.id);
  const descriptionTargets = opts.describeAll ? tables : tables.filter((t) => undescribed.has(qualifiedName(t.schema, t.name)));

  function pack(list: SchemaTable[], share = 1): DoctorBatch[] {
    return batchTables(list, LLM_DOCTOR_TABLE_BATCH_SIZE, LLM_DOCTOR_BATCH_CHAR_BUDGET * share);
  }
  const labelBatches = phases.includes("labels") ? pack(labelTargets) : [];
  const relationshipBatches = phases.includes("relationships") ? pack(tables) : [];
  const reviewBatch = phases.includes("labels") && labelBatches.length === 0 ? pack(tables)[0] : undefined;
  const batches: Record<DoctorPhase, DoctorBatch[]> = {
    labels: reviewBatch ? [reviewBatch] : labelBatches,
    descriptions: phases.includes("descriptions") ? pack(descriptionTargets, DESCRIPTION_BATCH_SHARE) : [],
    relationships: relationshipBatches,
  };

  yield {
    type: "scope",
    scope: {
      schemas: catalog.schemas.flatMap((s) => s.name ?? []),
      tables: tables.length,
      labelTargets: labelTargets.length,
      descriptionTargets: descriptionTargets.length,
      batches: {
        labels: batches.labels.length,
        descriptions: batches.descriptions.length,
        relationships: batches.relationships.length,
      },
      phases,
    },
  };
  for (const phase of phases) {
    if (batches[phase].length === 0) yield { type: "phase_done", phase };
  }
  const jobs: DoctorJob[] = DOCTOR_PHASES.flatMap((kind) => batches[kind].map((batch) => ({ kind, batch })));
  if (jobs.length === 0) return;

  const index = new TableIndex(tables);
  const virtualFks = await listVirtualFksForConnection(conn.id);
  const findings = new DoctorFindings(new TableIndex(describedTables), {
    connectionId: conn.id,
    overrides,
    virtualFks,
    maxTagsPerTable: LLM_DOCTOR_MAX_TAGS_PER_TABLE,
    describeAll: opts.describeAll ?? false,
  });
  const knownTags = await searchTags();
  const verifier = new RelationshipVerifier(conn, {
    sampleRows: opts.sampleRows,
    minMatchRatio: opts.minMatchRatio,
    concurrency: LLM_DOCTOR_CONCURRENCY,
    timeoutMs: LLM_DOCTOR_PROBE_TIMEOUT,
    timezone: await requestTimezone(),
    signal: opts.signal,
  });
  const firstLabelBatchId = batches.labels[0]?.id;
  const reviewFor = (batch: DoctorBatch): ConnectionReview => {
    if (batch.id !== firstLabelBatchId) return "skip";
    return reviewBatch ? "only" : "with-labels";
  };

  const remaining = new Map(DOCTOR_PHASES.map((phase) => [phase, batches[phase].length]));

  const channel = new Channel<AiDoctorEvent>();

  function runBatch({ kind, batch }: DoctorJob, signal: AbortSignal): Promise<boolean> {
    if (kind === "labels") return runLabels(catalog, batch, findings, knownTags, reviewFor(batch), channel, signal, opts);
    if (kind === "descriptions") return runDescriptions(catalog, batch, findings, channel, signal, opts);
    return runRelationships(catalog, batch, findings, index, virtualFks, verifier, channel, signal, opts);
  }

  const run = mapWithConcurrency(jobs, LLM_DOCTOR_CONCURRENCY, async (job) => {
    const { kind, batch } = job;
    if (opts.signal.aborted) return;
    channel.push({
      type: "batch_start",
      id: batch.id,
      kind,
      tables: batch.tables.map((t) => qualifiedName(t.schema, t.name)),
    });
    const timeout = AbortSignal.timeout(LLM_DOCTOR_BATCH_TIMEOUT);
    const signal = AbortSignal.any([opts.signal, timeout]);
    try {
      const reused = await runBatch(job, signal);
      if (reused) channel.push({ type: "batch_reused", id: batch.id, kind });
      channel.push({ type: "batch_done", id: batch.id, kind });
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
