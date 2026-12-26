import Papa from "papaparse";
import type { QueryResult } from "@/lib/types";
import { normalizeCellValue } from "@/lib/csv-value";

export function resultToCsv(result: QueryResult, columns?: string[]): string {
  const cols = columns ? result.columns.filter((c) => columns.includes(c.name)) : result.columns;
  const fields = cols.map((c) => c.name);
  const data = result.rows.map((row) => fields.map((f) => normalizeCellValue(row[f])));
  return Papa.unparse({ fields, data });
}

export function parseCsvLine(line: string): string[] {
  return Papa.parse<string[]>(line, { skipEmptyLines: true }).data[0] ?? [];
}

export function toCsvLine(values: string[]): string {
  return Papa.unparse([values], { escapeFormulae: true });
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

export function downloadBlob(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
