import type { Dialect, MappedError } from "@/app/api/database/driver";
import { ident, quote } from "@/lib/database/query";

export const duckdbDialect: Dialect = {
  engine: "duckdb",

  ident(name) {
    return ident(name, "duckdb");
  },

  quote(text) {
    return quote(text, "duckdb");
  },

  tableRef(catalog, schema, table) {
    if (!schema) return `${this.ident(catalog)}.${this.ident(table)}`;
    return `${this.ident(catalog)}.${this.ident(schema)}.${this.ident(table)}`;
  },

  placeholder(i) {
    return `$${i}`;
  },

  castToText(expr) {
    return `CAST(${expr} AS VARCHAR)`;
  },

  cast(expr, type) {
    return `CAST(${expr} AS ${type})`;
  },

  caseInsensitiveLike(expr, placeholder) {
    return `CAST(${expr} AS VARCHAR) ILIKE ${placeholder} ESCAPE '\\'`;
  },

  regexMatch(expr, placeholder) {
    return `regexp_matches(CAST(${expr} AS VARCHAR), ${placeholder}, 'i')`;
  },

  dateTrunc(expr) {
    return `date_trunc('day', ${expr})`;
  },

  likeEscapeChar: "\\",

  supportsReturning: false,
  supportsArrays: false,
  supportsSavepoints: false,

  beginReadOnly() {
    return [];
  },

  mapError(e): MappedError | null {
    const message = e instanceof Error ? e.message : String(e);
    if (message.startsWith("Conversion Error")) return { status: 400, message };
    if (message.startsWith("Binder Error") || message.startsWith("Catalog Error")) return { status: 400, message };
    return null;
  },
};
