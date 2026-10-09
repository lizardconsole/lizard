import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { EXPORT_CHUNK_SIZE } from "@/config";
import { DIALECT, statement, type Row } from "@/lib/metadata/db";
import { flushAudit } from "@/lib/metadata/store";
import { logger } from "@/lib/logger";
import { AbortError } from "@/lib/errors";
import { listBackupTables, quoteIdentifier } from "./schema";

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
  await flushAudit();
  for (const table of await listBackupTables()) {
    for await (const rows of pages(table, signal)) {
      yield rows.map((row) => `${JSON.stringify([table, row])}\n`).join("");
    }
  }
}

export function toStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const gzip = createGzip();
  pipeline(Readable.from(backupChunks(signal)), gzip, { signal }).catch((err) => {
    if (!signal.aborted) log.error({ err }, "backup export failed");
  });
  return Readable.toWeb(gzip) as ReadableStream<Uint8Array>;
}
