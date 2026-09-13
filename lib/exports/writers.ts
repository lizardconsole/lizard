import Papa from "papaparse";
import { normalizeCellValue } from "@/lib/csv-value";

export interface RowWriter {
  writeRows(rows: Record<string, unknown>[]): void;
  close(): void;
}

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

export function createRowWriter(format: "csv" | "json", sink: NodeJS.WritableStream, columns: string[]): RowWriter {
  return format === "csv" ? createCsvWriter(sink, columns) : createJsonWriter(sink);
}
