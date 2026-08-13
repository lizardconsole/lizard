// Format writers for table export (see app/api/data/crud.ts's runExport,
// which calls these once per fetched chunk) — pure, DB-agnostic, and stream
// to whatever sink they're given (an HTTP response for a direct export, a
// file for a queued one), so peak memory is one chunk, never the whole export.
import Papa from "papaparse";
import { normalizeCellValue } from "@/lib/csv-value";

export interface RowWriter {
  writeRows(rows: Record<string, unknown>[]): void;
  // Finalizes the file — for CSV this is a no-op (every row already stands
  // on its own), for JSON it closes the array framing opened on construction.
  close(): void;
}

// Field quoting/escaping (commas, embedded quotes, newlines) is papaparse's
// job, not hand-rolled — same library this app already uses for CSV import.
// A header is unparsed on the first chunk only; every chunk (header row
// included) has no trailing line ending of its own, so one is added between
// writes to keep chunk boundaries from running together.
function createCsvWriter(sink: NodeJS.WritableStream, columns: string[]): RowWriter {
  let wroteHeader = false;
  return {
    writeRows(rows) {
      const data = rows.map((row) => columns.map((c) => normalizeCellValue(row[c])));
      const csv = Papa.unparse({ fields: columns, data }, { header: !wroteHeader });
      sink.write(csv + "\r\n");
      wroteHeader = true;
    },
    close() {},
  };
}

// A plain JSON array of objects (not JSON Lines) — the file a user expects
// to open as one value — framed incrementally across chunks: "[" up front,
// a comma before every row after the first, "]" on close.
function createJsonWriter(sink: NodeJS.WritableStream): RowWriter {
  let wroteAny = false;
  sink.write("[");
  return {
    writeRows(rows) {
      for (const row of rows) {
        sink.write((wroteAny ? "," : "") + JSON.stringify(row));
        wroteAny = true;
      }
    },
    close() {
      sink.write("]");
    },
  };
}

export function createRowWriter(
  format: "csv" | "json",
  sink: NodeJS.WritableStream,
  columns: string[],
): RowWriter {
  return format === "csv" ? createCsvWriter(sink, columns) : createJsonWriter(sink);
}
