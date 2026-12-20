import type { Dialect, MappedError } from "@/app/api/database/driver";
import { ident } from "@/lib/database/query";

export const duckdbDialect: Dialect = {
  engine: "duckdb",

  quoteIdent(name) {
    return ident(name, "duckdb");
  },

  tableRef(catalog, schema, table) {
    return `${this.quoteIdent(catalog)}.${this.quoteIdent(schema)}.${this.quoteIdent(table)}`;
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
