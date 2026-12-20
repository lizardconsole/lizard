import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip, type Gzip } from "node:zlib";
import { EXPORT_BATCH_SIZE } from "@/config";
import { DIALECT, history, snapshot, type Row, statement } from "@/lib/metadata";
import { logAudit } from "@/lib/metadata/audit";
import { flushPrefs } from "@/lib/metadata/prefs-writes";
import { logger } from "@/lib/logger";
import { AbortError, isAbortError } from "@/lib/errors";
import { MANIFEST_TABLE, listBackupTables } from "./schema";
import { ident } from "@/lib/database/query";

const log = logger.child({ component: "backup-export" });
const POSITION = "lizard_backup_pos";

function pageSql(table: string, hasCursor: boolean): string {
  const from = ident(table, "postgres");
  const position = DIALECT === "postgres" ? "ctid" : "rowid";
  const select = `SELECT ${position}${DIALECT === "postgres" ? "::text" : ""} AS ${POSITION}, * FROM ${from}`;
  const where = hasCursor ? ` WHERE ${position} > ?${DIALECT === "postgres" ? "::tid" : ""}` : "";
  return `${select}${where} ORDER BY ${position} LIMIT ?`;
}

async function* pages(table: string, signal: AbortSignal): AsyncGenerator<Row[]> {
  let cursor: string | number | undefined;
  for (;;) {
    if (signal.aborted) throw new AbortError();
    const rows =
      cursor === undefined
        ? await statement(pageSql(table, false)).all(EXPORT_BATCH_SIZE)
        : await statement(pageSql(table, true)).all(cursor, EXPORT_BATCH_SIZE);
    if (rows.length === 0) return;
    cursor = rows[rows.length - 1]?.[POSITION] as string | number;
    yield rows.map(({ [POSITION]: _position, ...row }) => row);
    if (rows.length < EXPORT_BATCH_SIZE) return;
  }
}

async function* backupChunks(signal: AbortSignal): AsyncGenerator<string> {
  const counts: Record<string, number> = {};
  for (const table of await listBackupTables()) {
    counts[table] = 0;
    for await (const rows of pages(table, signal)) {
      counts[table] += rows.length;
      yield rows.map((row) => `${JSON.stringify([table, row])}\n`).join("");
    }
  }
  yield `${JSON.stringify([MANIFEST_TABLE, counts])}\n`;
}

async function drained(gzip: Gzip, signal: AbortSignal): Promise<void> {
  if (gzip.destroyed) throw new AbortError();
  const settled = new AbortController();
  const stop = AbortSignal.any([signal, settled.signal]);
  try {
    await Promise.race([once(gzip, "drain", { signal: stop }), once(gzip, "close", { signal: stop })]);
  } finally {
    settled.abort();
  }
  if (gzip.destroyed) throw new AbortError();
}

async function writeBackupFile(file: string, signal: AbortSignal): Promise<void> {
  const gzip = createGzip();
  const written = pipeline(gzip, createWriteStream(file));
  try {
    for await (const chunk of backupChunks(signal)) {
      if (!gzip.write(chunk)) await drained(gzip, signal);
    }
    gzip.end();
  } catch (err) {
    written.catch(() => {});
    gzip.destroy();
    throw err;
  }
  await written;
}

async function produceBackup(out: PassThrough, signal: AbortSignal): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "lizard-export-"));
  const file = join(dir, "backup.gzip");
  try {
    await logAudit.flush();
    await flushPrefs();
    await history.flush();
    await snapshot(() => writeBackupFile(file, signal));
    await pipeline(createReadStream(file), out, { signal });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function toStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const out = new PassThrough();
  produceBackup(out, signal).catch((err) => {
    if (!signal.aborted && !isAbortError(err)) log.error({ err }, "backup export failed");
    out.destroy(err instanceof Error ? err : new Error(String(err)));
  });
  return Readable.toWeb(out) as ReadableStream<Uint8Array>;
}
