import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { z } from "zod";
import { DIALECT, history, type CountRow, type Param, statement, transaction } from "@/lib/metadata";
import { ADMIN_TEAM } from "@/lib/auth/admin-team";
import { resetMetadataCaches } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { flushPrefs } from "@/lib/metadata/prefs";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { closePools } from "@/app/api/database/pool/pools";
import { CrudError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { MANIFEST_TABLE, listBackupTables, listTableColumns, resetIdentitySequences } from "./schema";
import { ident } from "@/lib/database/query";

const log = logger.child({ component: "backup-restore" });
const MAX_BATCH_PARAMS = 30_000;
const MAX_PROBLEMS = 20;
export const MAX_LINE_CHARS = 16 * 1024 * 1024;

const entrySchema = z.tuple([z.string(), z.record(z.string(), z.union([z.string(), z.number(), z.null()]))]);
const manifestSchema = z.record(z.string(), z.number().int().nonnegative());

type Cell = string | number | null;

export interface IgnoredSchema {
  tables: Record<string, number>;
  columns: Record<string, string[]>;
}

export interface RestoreResult {
  total: number;
  tables: Record<string, number>;
  ignored: IgnoredSchema;
  verified: boolean;
}

interface Validated {
  counts: Record<string, number>;
  ignored: IgnoredSchema;
  verified: boolean;
}

interface Batch {
  table: string;
  columns: string[];
  values: Param[][];
}

function incomplete(): CrudError {
  return new CrudError("The backup file is incomplete or not a valid gzip archive");
}

function lineTooLarge(): CrudError {
  return new CrudError("A line in the backup file is too large, so nothing was changed");
}

async function* readLines(file: string): AsyncGenerator<string> {
  const gunzip = createGunzip();
  pipeline(createReadStream(file), gunzip).catch(() => {});
  gunzip.setEncoding("utf8");
  let buffer = "";
  try {
    for await (const chunk of gunzip) {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        if (newline > MAX_LINE_CHARS) throw lineTooLarge();
        yield buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
      if (buffer.length > MAX_LINE_CHARS) throw lineTooLarge();
    }
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw incomplete();
  }
  if (buffer.trim()) yield buffer;
}

function parseEntry(line: string): [string, Record<string, Cell>] | null {
  try {
    return entrySchema.parse(JSON.parse(line));
  } catch {
    return null;
  }
}

async function spool(body: ReadableStream<Uint8Array>, file: string, signal: AbortSignal): Promise<void> {
  try {
    await pipeline(Readable.fromWeb(body as NodeReadableStream), createWriteStream(file), { signal });
  } catch (e) {
    if (signal.aborted) throw new CrudError("Restore cancelled", 499);
    throw e;
  }
}

function ensureNotCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new CrudError("Restore cancelled", 499);
}

async function validate(file: string, known: Map<string, Set<string>>, signal: AbortSignal): Promise<Validated> {
  const problems = new Set<string>();
  const counts: Record<string, number> = {};
  const ignored: IgnoredSchema = { tables: {}, columns: {} };
  let manifest: Record<string, number> | null = null;
  let lineNumber = 0;

  for await (const line of readLines(file)) {
    ensureNotCancelled(signal);
    lineNumber++;
    if (!line.trim()) continue;
    const entry = parseEntry(line);
    if (!entry) {
      problems.add(`line ${lineNumber} is not a valid ["table", {…}] entry`);
      continue;
    }
    const [table, row] = entry;
    if (manifest) {
      problems.add(`line ${lineNumber}: data found after the manifest`);
      continue;
    }
    if (table === MANIFEST_TABLE) {
      const parsed = manifestSchema.safeParse(row);
      if (parsed.success) manifest = parsed.data;
      else problems.add(`line ${lineNumber}: the manifest is malformed`);
      continue;
    }
    const columns = known.get(table);
    if (!columns) {
      ignored.tables[table] = (ignored.tables[table] ?? 0) + 1;
      continue;
    }
    let usable = 0;
    for (const column of Object.keys(row)) {
      if (columns.has(column)) usable++;
      else {
        const list = (ignored.columns[table] ??= []);
        if (!list.includes(column)) list.push(column);
      }
    }
    if (usable === 0) {
      problems.add(`line ${lineNumber}: a "${table}" row has no columns that exist in this version`);
      continue;
    }
    counts[table] = (counts[table] ?? 0) + 1;
  }

  if (manifest) {
    for (const table of new Set([...Object.keys(manifest), ...Object.keys(counts)])) {
      if (!known.has(table)) continue;
      if ((manifest[table] ?? 0) !== (counts[table] ?? 0)) {
        problems.add(`table "${table}" has ${counts[table] ?? 0} rows but the manifest expects ${manifest[table] ?? 0}`);
      }
    }
  }

  if (problems.size > 0) {
    const shown = [...problems].slice(0, MAX_PROBLEMS);
    const more = problems.size > shown.length ? [`…and ${problems.size - shown.length} more`] : [];
    throw new CrudError(["This backup can't be restored, so nothing was changed:", ...shown, ...more].join("\n"));
  }
  return { counts, ignored, verified: manifest !== null };
}

function insertSql(batch: Batch): string {
  const columns = batch.columns.map((column) => ident(column, "postgres")).join(", ");
  const tuple = `(${batch.columns.map(() => "?").join(", ")})`;
  const tuples = batch.values.map(() => tuple).join(", ");
  return `INSERT INTO ${ident(batch.table, "postgres")} (${columns}) VALUES ${tuples}`;
}

async function insertBatch(batch: Batch): Promise<void> {
  try {
    await statement(insertSql(batch)).run(...batch.values.flat());
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).split("\n")[0];
    throw new CrudError(`Restore failed on table "${batch.table}", so nothing was changed: ${message}`);
  }
}

async function loadRows(file: string, known: Map<string, Set<string>>, signal: AbortSignal): Promise<void> {
  let batch: Batch | null = null;
  async function flush(): Promise<void> {
    const pending = batch;
    batch = null;
    if (pending) await insertBatch(pending);
  }
  for await (const line of readLines(file)) {
    ensureNotCancelled(signal);
    if (!line.trim()) continue;
    const [table, row] = JSON.parse(line) as [string, Record<string, Cell>];
    if (table === MANIFEST_TABLE) continue;
    const knownColumns = known.get(table);
    if (!knownColumns) continue;
    const columns = Object.keys(row).filter((column) => knownColumns.has(column));
    const sameShape = batch && batch.table === table && batch.columns.join() === columns.join();
    const full = batch && (batch.values.length + 1) * batch.columns.length > MAX_BATCH_PARAMS;
    if (!sameShape || full) {
      await flush();
      batch = { table, columns, values: [] };
    }
    batch!.values.push(columns.map((c) => row[c] ?? null));
  }
  await flush();
}

async function verifyLoaded(tables: string[], expected: Record<string, number>): Promise<void> {
  for (const table of tables) {
    const row = await statement(`SELECT COUNT(*) AS n FROM ${ident(table, "postgres")}`).get<{ n: number }>();
    if (Number(row?.n ?? 0) !== (expected[table] ?? 0)) {
      throw new CrudError(`Restore verification failed on table "${table}", so nothing was changed`);
    }
  }
  if (DIALECT === "sqlite") {
    const orphans = await statement("PRAGMA foreign_key_check").all();
    if (orphans.length > 0) throw new CrudError("Restore verification found rows with missing parents, so nothing was changed");
  }
  const admins = await statement(
    `SELECT COUNT(*) AS n FROM users u
     JOIN team_members tm ON tm.user_id = u.id JOIN teams t ON t.id = tm.team_id
     WHERE t.name = ? AND u.disabled = 0`,
  ).get<CountRow>(ADMIN_TEAM);
  if (Number(admins?.n ?? 0) === 0) {
    throw new CrudError("This backup has no active admin user, so restoring it would lock everyone out. Nothing was changed.");
  }
}

function cleanUpAfterRestore(connections: string[]): void {
  try {
    for (const id of connections) closePools(id);
    resetMetadataCaches();
    invalidateCatalog();
  } catch (err) {
    log.error({ err }, "cleanup after a committed restore failed");
  }
}

async function connectionIds(): Promise<string[]> {
  return (await statement("SELECT id FROM connections").all<{ id: string }>()).map((r) => r.id);
}

async function replaceAll(
  file: string,
  known: Map<string, Set<string>>,
  expected: Record<string, number>,
  signal: AbortSignal,
): Promise<string[]> {
  const tables = [...known.keys()];
  const touched = new Set<string>();
  await transaction(async () => {
    if (DIALECT === "postgres") {
      await statement(
        `LOCK TABLE ${[...tables, "sessions", "app_keys"].map((table) => ident(table, "postgres")).join(", ")} IN EXCLUSIVE MODE`,
      ).run();
    }
    for (const id of await connectionIds()) touched.add(id);
    await statement("DELETE FROM sessions").run();
    await statement("DELETE FROM app_keys").run();
    for (const table of [...tables].reverse()) await statement(`DELETE FROM ${ident(table, "postgres")}`).run();
    await loadRows(file, known, signal);
    await verifyLoaded(tables, expected);
    await resetIdentitySequences();
    for (const id of await connectionIds()) touched.add(id);
  });
  return [...touched];
}

export async function restoreBackup(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<RestoreResult> {
  const dir = await mkdtemp(join(tmpdir(), "lizard-restore-"));
  const file = join(dir, "backup.gzip");
  try {
    await spool(body, file, signal);
    const known = await listTableColumns(await listBackupTables());
    const { counts, ignored, verified } = await validate(file, known, signal);
    await logAudit.flush();
    await flushPrefs();
    await history.flush();
    cleanUpAfterRestore(await replaceAll(file, known, counts, signal));
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    return { total, tables: counts, ignored, verified };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
