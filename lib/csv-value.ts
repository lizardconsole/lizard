interface BufferLikeValue {
  type?: string;
  data?: unknown[];
}

export function normalizeCellValue(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") {
    const o = v as BufferLikeValue;
    if (o.type === "Buffer" && Array.isArray(o.data)) return `\\x[${o.data.length} bytes]`;
    return JSON.stringify(v);
  }
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return String(v);
}
