import { generateText, hasToolCall, stepCountIs, tool } from "ai";
import { z } from "zod";
import type {
  ConnectionConfig,
  CoveredIndexSuggestion,
  Dashboard,
  IndexDoctorConnection,
  IndexDoctorEvent,
  IndexDoctorPanelRef,
  IndexImpact,
  IndexSuggestion,
  Panel,
  SchemaTable,
} from "@/lib/types";
import {
  LLM_INDEX_DOCTOR_BATCH_CHAR_BUDGET,
  LLM_INDEX_DOCTOR_BATCH_SIZE,
  LLM_INDEX_DOCTOR_CONCURRENCY,
  LLM_DEFAULT_TEMPERATURE,
} from "@/config";
import { Channel } from "@/lib/channel";
import { mapWithConcurrency } from "@/lib/concurrency";
import { errorMessage } from "@/lib/errors";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { schemaTables } from "@/lib/introspect/catalog-index";
import { optional } from "@/lib/zod";
import { tablesToDBML } from "@/lib/introspect/dbml";
import { createIndexSql, existingCoveringIndex, foldRedundantCandidates, indexName } from "@/lib/ai/index-coverage";
import { batchQueryGroups, groupPanelQueries, type QueryGroup } from "@/lib/ai/index-doctor-batches";
import { logAiUsage } from "@/lib/logger";
import { qualifiedName } from "@/lib/utils";
import { getConnection } from "@/lib/metadata/store";
import type { User } from "@/lib/auth/store";
import { permission } from "@/lib/auth/permission";
import { getAiModel } from "../provider";
import { toolInputObject } from "../agent";
import { INDEX_DOCTOR_SYSTEM, indexDoctorPrompt } from "./prompts";

const REPORT_TOOL = "report_indexes";
const MAX_INDEX_COLUMNS = 3;
export const SUPPORTED_ENGINES = new Set(["postgres", "mysql"]);
const IMPACT_ORDER: Record<IndexImpact, number> = { high: 0, medium: 1, low: 2 };

const reportSchema = z.object({
  suggestions: z
    .array(
      z.object({
        schema: optional(z.string()),
        table: z.string(),
        columns: z.array(z.string()).min(1),
        impact: z.enum(["high", "medium", "low"]).catch("medium"),
        reason: z.string().catch(""),
        queryIds: z.array(z.string()).catch([]),
      }),
    )
    .catch([]),
});

type ReportedIndex = z.output<typeof reportSchema>["suggestions"][number];

interface ConnectionWork {
  conn: ConnectionConfig;
  tables: SchemaTable[];
  groups: Map<string, QueryGroup>;
  batches: QueryGroup[][];
  reported: ReportedIndex[];
  done: number;
  failed: number;
  firstError: string | null;
}

interface BatchJob {
  work: ConnectionWork;
  batch: QueryGroup[];
}

interface Candidate {
  table: SchemaTable;
  columns: string[];
  impact: IndexImpact;
  reason: string;
  queryIds: Set<string>;
}

interface ConnectionResult {
  suggestions: IndexSuggestion[];
  covered: CoveredIndexSuggestion[];
}

function panelRef(panel: Panel): IndexDoctorPanelRef {
  return { id: panel.id, title: panel.title };
}

function panelsByConnection(panels: Panel[]): Map<string, Panel[]> {
  const grouped = new Map<string, Panel[]>();
  for (const panel of panels) {
    for (const id of new Set(panel.connections)) {
      grouped.set(id, [...(grouped.get(id) ?? []), panel]);
    }
  }
  return grouped;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function referencesTable(sql: string, table: SchemaTable): boolean {
  return new RegExp(`(^|[^\\w$])${escapeRegExp(table.name)}($|[^\\w$])`, "i").test(sql);
}

function referencedTables(tables: SchemaTable[], groups: QueryGroup[]): SchemaTable[] {
  const sql = groups.map((g) => g.sql).join("\n");
  return tables.filter((t) => referencesTable(sql, t));
}

function rowNotes(tables: SchemaTable[]): Map<string, string> {
  return new Map(
    tables.map((t) => [
      qualifiedName(t.schema, t.name),
      t.rowEstimate >= 0 ? `~${t.rowEstimate} rows` : "row count unknown (not analyzed)",
    ]),
  );
}

function findTable(tables: SchemaTable[], schema: string | null, name: string): SchemaTable | undefined {
  const byName = tables.filter((t) => t.name === name || t.name.toLowerCase() === name.toLowerCase());
  return byName.find((t) => t.schema === schema) ?? byName[0];
}

function resolveColumns(table: SchemaTable, columns: string[]): string[] | null {
  const resolved = columns.map(
    (name) =>
      table.columns.find((c) => c.name === name)?.name ?? table.columns.find((c) => c.name.toLowerCase() === name.toLowerCase())?.name,
  );
  if (resolved.some((name) => name === undefined)) return null;
  const unique = [...new Set(resolved as string[])];
  return unique.length > 0 && unique.length <= MAX_INDEX_COLUMNS ? unique : null;
}

function combineCandidates(into: Candidate, from: Candidate): Candidate {
  return {
    ...into,
    impact: IMPACT_ORDER[from.impact] < IMPACT_ORDER[into.impact] ? from.impact : into.impact,
    reason: into.reason || from.reason,
    queryIds: new Set([...into.queryIds, ...from.queryIds]),
  };
}

function candidatePanels(candidate: Candidate, groups: Map<string, QueryGroup>): IndexDoctorPanelRef[] {
  const cited = [...candidate.queryIds].map((id) => groups.get(id)).filter((g): g is QueryGroup => !!g);
  const sources = cited.length > 0 ? cited : [...groups.values()].filter((g) => referencesTable(g.sql, candidate.table));
  const panels = new Map<string, IndexDoctorPanelRef>();
  for (const group of sources) for (const panel of group.panels) panels.set(panel.id, panelRef(panel));
  return [...panels.values()];
}

function verify({ conn, tables, groups, reported }: ConnectionWork): ConnectionResult {
  const merged = new Map<string, Candidate>();
  for (const r of reported) {
    const table = findTable(tables, r.schema ?? null, r.table);
    const columns = table && resolveColumns(table, r.columns);
    if (!table || !columns) continue;
    const candidate: Candidate = { table, columns, impact: r.impact, reason: r.reason, queryIds: new Set(r.queryIds) };
    const key = qualifiedName(table.schema, table.name, ...columns);
    const existing = merged.get(key);
    merged.set(key, existing ? combineCandidates(existing, candidate) : candidate);
  }

  const covered: CoveredIndexSuggestion[] = [];
  const suggestions: IndexSuggestion[] = [];
  for (const candidate of foldRedundantCandidates([...merged.values()], combineCandidates)) {
    const { table, columns } = candidate;
    const existing = existingCoveringIndex(table, columns);
    if (existing) {
      covered.push({ schema: table.schema, table: table.name, columns, existingIndex: existing });
      continue;
    }
    const name = indexName(conn.engine, table.name, columns);
    suggestions.push({
      schema: table.schema,
      table: table.name,
      columns,
      name,
      sql: createIndexSql(conn.engine, table.schema, table.name, columns, name),
      impact: candidate.impact,
      reason: candidate.reason,
      panels: candidatePanels(candidate, groups),
    });
  }
  suggestions.sort((a, b) => IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact]);
  return { suggestions, covered };
}

async function analyzeBatch({ work, batch }: BatchJob, signal: AbortSignal): Promise<ReportedIndex[]> {
  const tables = referencedTables(work.tables, batch);
  if (tables.length === 0) return [];
  const result = await generateText({
    model: getAiModel(),
    abortSignal: signal,
    temperature: LLM_DEFAULT_TEMPERATURE,
    system: INDEX_DOCTOR_SYSTEM,
    prompt: indexDoctorPrompt(work.conn, tablesToDBML(tables, rowNotes(tables)), batch),
    tools: {
      [REPORT_TOOL]: tool({
        description: "Report the indexes that would speed up these queries, or an empty list.",
        inputSchema: reportSchema,
      }),
    },
    stopWhen: [hasToolCall(REPORT_TOOL), stepCountIs(2)],
  });
  logAiUsage(
    { tool: REPORT_TOOL, steps: result.steps.length },
    {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      cacheReadTokens: result.usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: result.usage.inputTokenDetails?.cacheWriteTokens,
    },
  );
  const call = result.toolCalls.find((c) => c.toolName === REPORT_TOOL);
  if (!call) throw new Error("The model did not report any index suggestions — try again.");
  return reportSchema.parse(toolInputObject(call.input, REPORT_TOOL)).suggestions;
}

async function prepareConnection(conn: ConnectionConfig, panels: Panel[]): Promise<ConnectionWork> {
  const catalog = await getConnectionCatalog(conn);
  if (catalog.error) throw new Error(catalog.error);
  const groups = groupPanelQueries(panels);
  return {
    conn,
    tables: schemaTables(catalog),
    groups: new Map(groups.map((g) => [g.id, g])),
    batches: batchQueryGroups(groups, { maxQueries: LLM_INDEX_DOCTOR_BATCH_SIZE, maxChars: LLM_INDEX_DOCTOR_BATCH_CHAR_BUDGET }),
    reported: [],
    done: 0,
    failed: 0,
    firstError: null,
  };
}

function finishEvent(work: ConnectionWork): IndexDoctorEvent {
  const total = work.batches.length;
  if (total > 0 && work.failed === total) {
    return { type: "connection_error", connection: work.conn.name, message: work.firstError ?? "Every batch failed." };
  }
  return { type: "suggestions", connection: work.conn.name, ...verify(work), failedBatches: work.failed, totalBatches: total };
}

function unsupportedReason(conn: ConnectionConfig | null): string | null {
  if (!conn) return "This connection no longer exists.";
  if (!SUPPORTED_ENGINES.has(conn.engine)) return "Index suggestions are only available for PostgreSQL and MySQL connections.";
  return null;
}

export async function* analyzeDashboardIndexes(dashboard: Dashboard, user: User, signal: AbortSignal): AsyncGenerator<IndexDoctorEvent> {
  const plan: IndexDoctorConnection[] = [];
  const supported: [ConnectionConfig, Panel[]][] = [];
  for (const [id, panels] of panelsByConnection(dashboard.panels)) {
    const conn = await getConnection(id);
    const reason = unsupportedReason(conn);
    const name = conn?.name ?? id;
    plan.push({
      name,
      label: conn?.label ?? name,
      engine: conn?.engine ?? "postgres",
      panels: panels.map(panelRef),
      unsupportedReason: reason,
      canApply: !!conn && !reason && !conn.readOnly && (await permission.can.write(user, conn.id)),
    });
    if (conn && !reason) supported.push([conn, panels]);
  }
  yield { type: "plan", connections: plan };

  const channel = new Channel<IndexDoctorEvent>();
  const done = (async () => {
    const prepared = await mapWithConcurrency(supported, LLM_INDEX_DOCTOR_CONCURRENCY, async ([conn, panels]) => {
      try {
        const work = await prepareConnection(conn, panels);
        channel.push({ type: "progress", connection: conn.name, done: 0, total: work.batches.length });
        if (work.batches.length === 0) channel.push(finishEvent(work));
        return work;
      } catch (e) {
        channel.push({ type: "connection_error", connection: conn.name, message: errorMessage(e) });
        return null;
      }
    });

    const jobs = prepared.flatMap((work) => (work ? work.batches.map((batch) => ({ work, batch })) : []));
    await mapWithConcurrency(jobs, LLM_INDEX_DOCTOR_CONCURRENCY, async (job) => {
      const { work } = job;
      try {
        work.reported.push(...(await analyzeBatch(job, signal)));
      } catch (e) {
        work.failed++;
        work.firstError ??= errorMessage(e);
      }
      work.done++;
      channel.push({ type: "progress", connection: work.conn.name, done: work.done, total: work.batches.length });
      if (work.done === work.batches.length) channel.push(finishEvent(work));
    });
  })().finally(() => channel.end());

  yield* channel;
  await done;
}
