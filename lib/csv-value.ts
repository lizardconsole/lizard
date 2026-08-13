// Pre-CSV/JSON-safe normalization for a raw DB cell value, shared by the
// client (lib/csv.ts) and server (lib/exports/writers.ts) writers — a
// Buffer-shaped object renders as its byte length rather than a huge
// base64 dump, anything else non-primitive gets JSON.stringify'd. Actual
// field quoting/escaping (commas, embedded quotes, newlines) is delegated
// to papaparse in both writers — this only decides what representation a
// value gets before that, which papaparse can't know on its own.
export function normalizeCellValue(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") {
    const o = v as { type?: string; data?: unknown[] };
    if (o.type === "Buffer" && Array.isArray(o.data)) return `\\x[${o.data.length} bytes]`;
    return JSON.stringify(v);
  }
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return String(v);
}
