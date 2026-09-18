import { generateText, hasToolCall, stepCountIs, tool, type LanguageModelUsage } from "ai";
import { z } from "zod";
import {
  DOCTOR_PHASES,
  type AiDoctorEvent,
  type ConnectionCatalog,
  type DoctorBatchKind,
  type DoctorPhase,
  type TableInfo,
} from "@/lib/types";
import {
  AI_DOCTOR_CANDIDATE_TABLES,
  AI_DOCTOR_CONCURRENCY,
  AI_DOCTOR_MAX_TAGS_PER_TABLE,
  AI_DOCTOR_NAME_INDEX_CHAR_BUDGET,
  AI_DOCTOR_PROBE_TIMEOUT_MS,
  AI_DOCTOR_TABLE_BATCH,
  AI_TEMPERATURE_DEFAULT,
} from "@/config";
import { requestTimezone } from "@/lib/timezone";
import { Channel } from "@/lib/channel";
import { mapWithConcurrency } from "@/lib/concurrency";
import { errorMessage } from "@/lib/errors";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { dbmlTableKey, tablesToDbml, virtualFkColumnNotes } from "@/lib/introspect/dbml";
import { allTables, batchTables, unlabelledTables, TableIndex, type DoctorBatch } from "@/lib/ai/doctor-batches";
import { DoctorFindings } from "@/lib/ai/doctor-findings";
import { RelationshipVerifier } from "@/lib/ai/relationship-verifier";
import { logAiError, logAiUsage } from "@/lib/logger";
import {
  getConnection,
  listTableOverridesForConnection,
  listVirtualFksForConnection,
  searchTags,
} from "@/lib/metadata/store";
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

function labelNotes(connectionId: string): Map<string, string> {
  const notes = new Map<string, string>();
  for (const o of listTableOverridesForConnection(connectionId)) {
    const bits = [o.label ? `label: "${o.label}"` : null, o.tags.length ? `tags: ${o.tags.join(", ")}` : null]
      .filter(Boolean)
      .join(" — ");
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
  opts: DiagnoseOptions,
): Promise<LabelRunResult> {
  const result = await generateText({
    model: getAiModel(),
    abortSignal: opts.signal,
    temperature: opts.temperature ?? AI_TEMPERATURE_DEFAULT,
    system: LABEL_SYSTEM,
    prompt: labelPrompt(conn, {
      dbml: tablesToDbml(batch.tables, notes),
      knownTags,
      review,
    }),
    tools: {
      [LABELS_TOOL]: tool({
        description: "Report a label, tags and a note for every table.",
        inputSchema: labelsSchema,
      }),
    },
    stopWhen: [hasToolCall(LABELS_TOOL), stepCountIs(2)],
  });
  const raw = payload(result, LABELS_TOOL, labelsSchema);
  return {
    event: { type: "tables", id: batch.id, tables: review === "only" ? [] : findings.acceptTables(raw.tables) },
    connectionNote: review === "skip" ? null : (raw.connectionNote ?? null),
  };
}

async function runRelationships(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  index: TableIndex,
  tableNotes: Map<string, string>,
  columnNotes: Map<string, string>,
  verifier: RelationshipVerifier,
  channel: Channel<AiDoctorEvent>,
  opts: DiagnoseOptions,
): Promise<AiDoctorEvent> {
  const scope = index.relationshipScope(batch.tables, {
    charBudget: AI_DOCTOR_NAME_INDEX_CHAR_BUDGET,
    perColumn: AI_DOCTOR_CANDIDATE_TABLES,
  });
  const dbml = tablesToDbml(scope, tableNotes, columnNotes);
  const sources = batch.tables.map((t) => dbmlTableKey(t.schema, t.name));
  const result = await generateText({
    model: getAiModel(),
    abortSignal: opts.signal,
    temperature: opts.temperature ?? AI_TEMPERATURE_DEFAULT,
    system: RELATIONSHIP_SYSTEM,
    prompt: relationshipPrompt(conn, dbml, sources),
    tools: {
      [RELATIONSHIPS_TOOL]: tool({
        description: "Report the undeclared relationships found, or none.",
        inputSchema: relationshipsSchema,
      }),
    },
    stopWhen: [hasToolCall(RELATIONSHIPS_TOOL), stepCountIs(opts.relationshipSteps)],
  });
  const raw = payload(result, RELATIONSHIPS_TOOL, relationshipsSchema);
  const candidates = findings.acceptRelationships(
    raw.relationships.map((r) => ({ ...r, label: r.label ?? null, joinHint: r.joinHint ?? null })),
  );

  const { verified, rejected, warnings } = await verifier.verify(candidates);
  for (const message of warnings) channel.push({ type: "batch_error", id: batch.id, kind: "relationships", message });
  if (rejected.length > 0) {
    channel.push({ type: "rejected", id: batch.id, count: rejected.length, minMatchRatio: opts.minMatchRatio });
  }

  return { type: "relationships", id: batch.id, relationships: verified };
}

export async function* diagnoseConnection(opts: DiagnoseOptions): AsyncGenerator<AiDoctorEvent> {
  const conn = getConnection(opts.connectionId);
  if (!conn) throw new Error("Connection not found");
  if (conn.disabled) throw new Error(`"${conn.name}" is disabled — enable it before running the doctor.`);

  const introspected = await getConnectionCatalog(conn);
  if (introspected.error) throw new Error(`Couldn't read the schema for ${conn.name}: ${introspected.error}`);
  const catalog: ConnectionCatalog = { ...introspected, description: conn.description, tags: conn.tags };

  const tables: TableInfo[] = allTables(catalog).filter((t) => t.columns.length > 0);
  const overrides = listTableOverridesForConnection(conn.id);
  const phases = opts.phases.length ? opts.phases : DOCTOR_PHASES;
  const labelTargets = opts.relabelAll ? tables : unlabelledTables(tables, overrides, conn.id);

  const labelBatches = phases.includes("labels") ? batchTables(labelTargets, AI_DOCTOR_TABLE_BATCH) : [];
  const relationshipBatches = phases.includes("relationships") ? batchTables(tables, AI_DOCTOR_TABLE_BATCH) : [];
  const reviewBatch =
    phases.includes("labels") && labelBatches.length === 0 ? batchTables(tables, AI_DOCTOR_TABLE_BATCH)[0] : undefined;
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
  const virtualFks = listVirtualFksForConnection(conn.id);
  const findings = new DoctorFindings(index, {
    connectionId: conn.id,
    overrides,
    virtualFks,
    maxTagsPerTable: AI_DOCTOR_MAX_TAGS_PER_TABLE,
  });
  const tableNotes = labelNotes(conn.id);
  const columnNotes = virtualFkColumnNotes(virtualFks, conn.id, {
    resolveConnectionName: () => conn.name,
    inScope: () => true,
  });
  const knownTags = searchTags();
  const verifier = new RelationshipVerifier(conn, {
    sampleRows: opts.sampleRows,
    minMatchRatio: opts.minMatchRatio,
    concurrency: AI_DOCTOR_CONCURRENCY,
    timeoutMs: AI_DOCTOR_PROBE_TIMEOUT_MS,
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
  const run = mapWithConcurrency(jobs, AI_DOCTOR_CONCURRENCY, async ({ kind, batch }) => {
    if (opts.signal.aborted) return;
    channel.push({
      type: "batch_start",
      id: batch.id,
      kind,
      tables: batch.tables.map((t) => dbmlTableKey(t.schema, t.name)),
    });
    try {
      if (kind === "labels") {
        const { event, connectionNote } = await runLabels(
          catalog,
          batch,
          findings,
          tableNotes,
          knownTags,
          reviewFor(batch),
          opts,
        );
        channel.push(event);
        if (connectionNote) channel.push({ type: "connection_note", note: connectionNote });
      } else {
        channel.push(
          await runRelationships(catalog, batch, findings, index, tableNotes, columnNotes, verifier, channel, opts),
        );
      }
    } catch (e) {
      if (opts.signal.aborted) throw e;
      logAiError(e);
      channel.push({ type: "batch_error", id: batch.id, kind, message: errorMessage(e) });
    }
    const left = (remaining.get(kind) ?? 1) - 1;
    remaining.set(kind, left);
    if (left === 0) channel.push({ type: "phase_done", phase: kind });
  }).finally(() => channel.end());
  run.catch(() => {});

  for await (const event of channel) yield event;
  await run;
}
