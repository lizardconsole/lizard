import { once } from "node:events";
import { Readable } from "node:stream";
import { createGzip, type Gzip } from "node:zlib";
import { EXPORT_CHUNK_SIZE } from "@/config";
import { DIALECT, snapshot, statement, type Row } from "@/lib/metadata/db";
import { flushAudit } from "@/lib/metadata/store";
import { logger } from "@/lib/logger";
import { AbortError, isAbortError } from "@/lib/errors";
import { MANIFEST_TABLE, listBackupTables, quoteIdentifier } from "./schema";

const log = logger.child({ component: "backup-export" });
const POSITION = "lizard_backup_pos";

function pageSql(table: string, hasCursor: boolean): string {
  const from = quoteIdentifier(table);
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
        ? await statement(pageSql(table, false)).all(EXPORT_CHUNK_SIZE)
        : await statement(pageSql(table, true)).all(cursor, EXPORT_CHUNK_SIZE);
    if (rows.length === 0) return;
    cursor = rows[rows.length - 1]?.[POSITION] as string | number;
    yield rows.map(({ [POSITION]: _position, ...row }) => row);
    if (rows.length < EXPORT_CHUNK_SIZE) return;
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
  const settled = new AbortController();
  const stop = AbortSignal.any([signal, settled.signal]);
  try {
    await Promise.race([once(gzip, "drain", { signal: stop }), once(gzip, "close", { signal: stop })]);
  } finally {
    settled.abort();
  }
  if (gzip.destroyed) throw new AbortError();
}

async function writeBackup(gzip: Gzip, signal: AbortSignal): Promise<void> {
  for await (const chunk of backupChunks(signal)) {
    if (!gzip.write(chunk)) await drained(gzip, signal);
  }
  gzip.end();
}

export function toStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const gzip = createGzip();
  flushAudit()
    .then(() => snapshot(() => writeBackup(gzip, signal)))
    .catch((err) => {
      if (!signal.aborted && !isAbortError(err)) log.error({ err }, "backup export failed");
      gzip.destroy(err instanceof Error ? err : new Error(String(err)));
    });
  return Readable.toWeb(gzip) as ReadableStream<Uint8Array>;
}
