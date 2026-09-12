import { generateText, hasToolCall, stepCountIs, tool, type LanguageModelUsage } from "ai";
import { z } from "zod";
import type { AiDoctorEvent, ConnectionCatalog, DoctorBatchKind, TableInfo } from "@/lib/types";
import {
  AI_DOCTOR_CANDIDATE_TABLES,
  AI_DOCTOR_CONCURRENCY,
  AI_DOCTOR_MAX_TAGS_PER_TABLE,
  AI_DOCTOR_NAME_INDEX_CHAR_BUDGET,
  AI_DOCTOR_TABLE_BATCH,
  AI_TEMPERATURE_DEFAULT,
} from "@/config";
import { Channel } from "@/lib/channel";
import { mapWithConcurrency } from "@/lib/concurrency";
import { errorMessage } from "@/lib/errors";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { dbmlTableKey, tablesToDbml, virtualFkColumnNotes } from "@/lib/introspect/dbml";
import { allTables, batchTables, TableIndex, type DoctorBatch } from "@/lib/ai/doctor-batches";
import { DoctorFindings } from "@/lib/ai/doctor-findings";
import { logAiError, logAiUsage } from "@/lib/logger";
import {
  getConnection,
  listTableOverridesForConnection,
  listVirtualFksForConnection,
  searchTags,
} from "@/lib/metadata/store";
import { getAiModel } from "../provider";
import { toolInputObject } from "../agent";
import { LABEL_SYSTEM, RELATIONSHIP_SYSTEM, labelPrompt, relationshipPrompt } from "./prompts";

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
        label: z.string().nullish().catch(null),
        joinHint: z.string().nullish().catch(null),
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
  signal: AbortSignal;
  temperature?: number;
}

interface ToolOutcome {
  steps: readonly unknown[];
  usage: LanguageModelUsage;
  toolCalls: readonly { toolName: string; input: unknown }[];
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
    const bits = [o.label ? `already labelled "${o.label}"` : null, o.tags.length ? `tags: ${o.tags.join(", ")}` : null]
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
  opts: DiagnoseOptions,
): Promise<AiDoctorEvent> {
  const result = await generateText({
    model: getAiModel(),
    abortSignal: opts.signal,
    temperature: opts.temperature ?? AI_TEMPERATURE_DEFAULT,
    system: LABEL_SYSTEM,
    prompt: labelPrompt(conn, tablesToDbml(batch.tables, notes), knownTags),
    tools: {
      [LABELS_TOOL]: tool({
        description: "Report a label, tags and a note for every table.",
        inputSchema: labelsSchema,
      }),
    },
    stopWhen: [hasToolCall(LABELS_TOOL), stepCountIs(2)],
  });
  const raw = payload(result, LABELS_TOOL, labelsSchema);
  return { type: "tables", id: batch.id, tables: findings.acceptTables(raw.tables) };
}

async function runRelationships(
  conn: ConnectionCatalog,
  batch: DoctorBatch,
  findings: DoctorFindings,
  index: TableIndex,
  columnNotes: Map<string, string>,
  opts: DiagnoseOptions,
): Promise<AiDoctorEvent> {
  const scope = index.relationshipScope(batch.tables, {
    charBudget: AI_DOCTOR_NAME_INDEX_CHAR_BUDGET,
    perColumn: AI_DOCTOR_CANDIDATE_TABLES,
  });
  const dbml = tablesToDbml(scope, undefined, columnNotes);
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
    stopWhen: [hasToolCall(RELATIONSHIPS_TOOL), stepCountIs(2)],
  });
  const raw = payload(result, RELATIONSHIPS_TOOL, relationshipsSchema);
  return {
    type: "relationships",
    id: batch.id,
    relationships: findings.acceptRelationships(
      raw.relationships.map((r) => ({ ...r, label: r.label ?? null, joinHint: r.joinHint ?? null })),
    ),
  };
}

export async function* diagnoseConnection(opts: DiagnoseOptions): AsyncGenerator<AiDoctorEvent> {
  const conn = getConnection(opts.connectionId);
  if (!conn) throw new Error("Connection not found");
  if (conn.disabled) throw new Error(`"${conn.name}" is disabled — enable it before running the doctor.`);

  const catalog = await getConnectionCatalog(conn);
  if (catalog.error) throw new Error(`Couldn't read the schema for ${conn.name}: ${catalog.error}`);

  const tables: TableInfo[] = allTables(catalog).filter((t) => t.columns.length > 0);
  const batches = batchTables(tables, AI_DOCTOR_TABLE_BATCH);
  yield {
    type: "scope",
    tables: tables.length,
    schemas: catalog.schemas.map((s) => s.name),
    batches: batches.length,
  };
  if (tables.length === 0) return;

  const index = new TableIndex(tables);
  const virtualFks = listVirtualFksForConnection(conn.id);
  const findings = new DoctorFindings(index, {
    connectionId: conn.id,
    overrides: listTableOverridesForConnection(conn.id),
    virtualFks,
    maxTagsPerTable: AI_DOCTOR_MAX_TAGS_PER_TABLE,
  });
  const tableNotes = labelNotes(conn.id);
  const columnNotes = virtualFkColumnNotes(virtualFks, conn.id, {
    resolveConnectionName: () => conn.name,
    inScope: () => true,
  });
  const knownTags = searchTags();

  const jobs: DoctorJob[] = batches.flatMap((batch) => [
    { kind: "labels" as const, batch },
    { kind: "relationships" as const, batch },
  ]);

  const channel = new Channel<AiDoctorEvent>();
  const run = mapWithConcurrency(jobs, AI_DOCTOR_CONCURRENCY, async ({ kind, batch }) => {
    channel.push({
      type: "batch_start",
      id: batch.id,
      kind,
      tables: batch.tables.map((t) => dbmlTableKey(t.schema, t.name)),
    });
    try {
      channel.push(
        kind === "labels"
          ? await runLabels(catalog, batch, findings, tableNotes, knownTags, opts)
          : await runRelationships(catalog, batch, findings, index, columnNotes, opts),
      );
    } catch (e) {
      if (opts.signal.aborted) throw e;
      logAiError(e);
      channel.push({ type: "batch_error", id: batch.id, kind, message: errorMessage(e) });
    }
  }).finally(() => channel.end());
  run.catch(() => {});

  for await (const event of channel) yield event;
  await run;
}
