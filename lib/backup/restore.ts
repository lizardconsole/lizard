import { z } from "zod";
import { statement, type Param } from "@/lib/metadata/db";
import { resetMetadataCaches } from "@/lib/metadata/store";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { CrudError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isSafeIdentifier, listBackupTables, quoteIdentifier, resetIdentitySequences } from "./schema";

const log = logger.child({ component: "backup-restore" });
const MAX_BATCH_PARAMS = 30_000;

const lineSchema = z.tuple([z.string(), z.record(z.string(), z.union([z.string(), z.number(), z.null()]))]);

export interface RestoreResult {
  inserted: number;
  skipped: number;
  tables: Record<string, number>;
}

interface Batch {
  table: string;
  columns: string[];
  values: Param[][];
}

async function* readLines(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<string> {
  const text = body
    .pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
    .pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>);
  let buffer = "";
  try {
    for await (const chunk of text) {
      if (signal.aborted) throw new CrudError("Restore cancelled", 499);
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        yield buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw new CrudError("The backup file is incomplete or not a valid gzip archive");
  }
  if (buffer.trim()) yield buffer;
}

function parseLine(line: string): { table: string; row: Record<string, string | number | null> } | null {
  try {
    const [table, row] = lineSchema.parse(JSON.parse(line));
    return { table, row };
  } catch {
    return null;
  }
}

function insertSql(batch: Batch, rowCount: number): string {
  const columns = batch.columns.map(quoteIdentifier).join(", ");
  const tuple = `(${batch.columns.map(() => "?").join(", ")})`;
  const tuples = Array.from({ length: rowCount }, () => tuple).join(", ");
  return `INSERT INTO ${quoteIdentifier(batch.table)} (${columns}) VALUES ${tuples} ON CONFLICT DO NOTHING`;
}

async function insertBatch(batch: Batch, result: RestoreResult): Promise<void> {
  try {
    const { changes } = await statement(insertSql(batch, batch.values.length)).run(...batch.values.flat());
    result.inserted += changes;
    result.tables[batch.table] = (result.tables[batch.table] ?? 0) + changes;
    result.skipped += batch.values.length - changes;
    return;
  } catch (err) {
    log.debug({ err, table: batch.table }, "batch insert failed, retrying row by row");
  }
  for (const values of batch.values) {
    try {
      const { changes } = await statement(insertSql(batch, 1)).run(...values);
      result.inserted += changes;
      result.tables[batch.table] = (result.tables[batch.table] ?? 0) + changes;
      result.skipped += 1 - changes;
    } catch {
      result.skipped++;
    }
  }
}

export async function restoreBackup(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<RestoreResult> {
  const result: RestoreResult = { inserted: 0, skipped: 0, tables: {} };
  const tables = new Set(await listBackupTables());
  let batch: Batch | null = null;
  const flush = async () => {
    const pending = batch;
    batch = null;
    if (pending) await insertBatch(pending, result);
  };
  try {
    for await (const line of readLines(body, signal)) {
      if (!line.trim()) continue;
      const parsed = parseLine(line);
      const columns = parsed ? Object.keys(parsed.row) : [];
      if (!parsed || !tables.has(parsed.table) || columns.length === 0 || !columns.every(isSafeIdentifier)) {
        result.skipped++;
        continue;
      }
      const { table, row } = parsed;
      const sameShape = batch && batch.table === table && batch.columns.join() === columns.join();
      const full = batch && (batch.values.length + 1) * batch.columns.length > MAX_BATCH_PARAMS;
      if (!sameShape || full) {
        await flush();
        batch = { table, columns, values: [] };
      }
      batch!.values.push(columns.map((c) => row[c] ?? null));
    }
    await flush();
  } finally {
    await resetIdentitySequences();
    resetMetadataCaches();
    invalidateCatalog();
  }
  return result;
}
