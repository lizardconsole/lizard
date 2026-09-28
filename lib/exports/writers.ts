import Papa from "papaparse";
import { normalizeCellValue } from "@/lib/csv-value";
import type { AbortOptions } from "@/lib/types";

export interface RowWriter {
  rows(rows: Record<string, unknown>[]): Promise<void>;
  close(): Promise<void>;
}

function write(sink: NodeJS.WritableStream, chunk: string, { signal }: AbortOptions): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Query cancelled"));
  if (sink.write(chunk)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      sink.removeListener("drain", onDrain);
      sink.removeListener("close", onClose);
      signal.removeEventListener("abort", onAbort);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error("Export stream closed"));
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason ?? new Error("Query cancelled"));
    };
    sink.once("drain", onDrain);
    sink.once("close", onClose);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function createCsvWriter(sink: NodeJS.WritableStream, columns: string[], opts: AbortOptions): RowWriter {
  let wroteHeader = false;
  return {
    async rows(rows) {
      const data = rows.map((row) => columns.map((c) => normalizeCellValue(row[c])));
      const csv = Papa.unparse({ fields: columns, data }, { header: !wroteHeader });
      wroteHeader = true;
      await write(sink, csv + "\r\n", opts);
    },
    async close() {},
  };
}

function createJsonWriter(sink: NodeJS.WritableStream, opts: AbortOptions): RowWriter {
  let wroteAny = false;
  return {
    async rows(rows) {
      if (rows.length === 0) return;
      const body = rows.map((row) => JSON.stringify(row)).join(",");
      const chunk = (wroteAny ? "," : "[") + body;
      wroteAny = true;
      await write(sink, chunk, opts);
    },
    async close() {
      await write(sink, wroteAny ? "]" : "[]", opts);
    },
  };
}

export function createRowWriter(format: "csv" | "json", sink: NodeJS.WritableStream, columns: string[], opts: AbortOptions): RowWriter {
  return format === "csv" ? createCsvWriter(sink, columns, opts) : createJsonWriter(sink, opts);
}
