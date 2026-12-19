import { IMPORT_MAX_ERROR_DETAILS, IMPORT_MAX_ERRORS } from "@/config";
import { CrudError } from "@/lib/errors";
import type { AbortOptions } from "@/lib/types";

export type ImportFormat = "csv" | "ndjson" | "json";

export type ImportMapping = Record<string, string>;

export interface ImportRow {
  index: number;
  data: Record<string, unknown>;
}

export type ImportRecord = ImportRow | { index: number; error: string };

export interface ImportRowError {
  row: number;
  message: string;
}

export interface ImportResult {
  inserted: number;
  errorCount: number;
  errors: ImportRowError[];
  stoppedEarly: boolean;
}

export class ImportTally {
  inserted = 0;
  errorCount = 0;
  errors: ImportRowError[] = [];
  stoppedEarly = false;

  addError(row: number, message: string): void {
    this.errorCount++;
    if (this.errors.length < IMPORT_MAX_ERROR_DETAILS) this.errors.push({ row, message });
  }

  get overLimit(): boolean {
    return this.errorCount >= IMPORT_MAX_ERRORS;
  }

  result(): ImportResult {
    return { inserted: this.inserted, errorCount: this.errorCount, errors: this.errors, stoppedEarly: this.stoppedEarly };
  }
}

export async function batchImportRecords(
  records: AsyncIterable<ImportRecord>,
  targetColumns: string[],
  batchSize: number,
  tally: ImportTally,
  flush: (batch: ImportRow[]) => Promise<void>,
  { signal }: AbortOptions,
): Promise<void> {
  const assertNotAborted = () => {
    if (signal.aborted) throw new CrudError("Import cancelled", 499);
  };
  let batch: ImportRow[] = [];
  for await (const record of records) {
    assertNotAborted();
    if ("error" in record) tally.addError(record.index, record.error);
    else if (!targetColumns.some((c) => Object.hasOwn(record.data, c))) tally.addError(record.index, "No mapped columns in this row");
    else batch.push(record);

    if (batch.length >= batchSize) {
      assertNotAborted();
      await flush(batch);
      batch = [];
    }
    if (tally.overLimit) {
      tally.stoppedEarly = true;
      return;
    }
  }
  assertNotAborted();
  if (batch.length > 0) await flush(batch);
}
