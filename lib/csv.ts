import Papa from "papaparse";
import type { QueryResult } from "@/lib/types";
import { normalizeCellValue } from "@/lib/csv-value";

// Field quoting/escaping (commas, embedded quotes, newlines) is papaparse's
// job, not hand-rolled — same library this app already uses for CSV import,
// now used for the write side too.
export function resultToCsv(result: QueryResult, columns?: string[]): string {
  const cols = columns ? result.columns.filter((c) => columns.includes(c.name)) : result.columns;
  const fields = cols.map((c) => c.name);
  const data = result.rows.map((row) => fields.map((f) => normalizeCellValue(row[f])));
  return Papa.unparse({ fields, data });
}

export function resultToJson(result: QueryResult, columns?: string[]): string {
  const cols = columns ? result.columns.filter((c) => columns.includes(c.name)) : result.columns;
  const rows = result.rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const c of cols) out[c.name] = row[c.name];
    return out;
  });
  return JSON.stringify(rows, null, 2);
}

// Triggers a browser download of a Blob via a transient <a download> click —
// no server round-trip, the data's already in the browser.
export function downloadBlob(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  // Firefox only honors a click on an anchor that's actually in the document,
  // and revoking the URL in the same tick cancels the download it just
  // started — both browsers need the object URL to outlive the click.
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
