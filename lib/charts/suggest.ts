// Chart-type suggestion engine: inspect a query result's columns (types,
// cardinality) and rank sensible chart forms (one-click "Visualize").
import type { ChartType, QueryResult } from "@/lib/types";

export type ColumnRole = "temporal" | "numeric" | "categorical" | "other";

export interface Suggestion {
  chartType: ChartType;
  xField: string | null;
  yFields: string[];
  seriesField: string | null;
  reason: string;
}

const TEMPORAL_TYPES = /date|time/i;
const NUMERIC_TYPES = /int|numeric|double|real|float|decimal|bigint|hugeint|smallint/i;
// An identifier, not a measure: "id" or "customer_id" labels a row — it's
// never worth plotting/averaging on a chart even when its SQL type is a
// real integer. Excluded from the numeric role entirely; still eligible to
// fall through to categorical/other below like any other column.
const ID_COLUMN = /(^|_)id$/i;
// Digit-looking but not a quantity — a phone number, fax, zip/postal code,
// or SSN is still conceptually text even when every value happens to parse
// as a number. Deliberately name-based, NOT a declared-SQL-type exclusion:
// a federated (DuckDB) query widens a UNION of a numeric column from one
// service with a text column from another to "varchar" too, and that
// column's *content* is still a genuine numeric measure — excluding by
// declared type would misclassify every federated measure that gets
// widened this way, which is worse than the false positives a name list
// might miss.
const NON_MEASURE_COLUMN = /(^|_)(phone|fax|zip|zipcode|postal|postcode|ssn)(_|$)/i;

// True for a string shaped like a real calendar date — year-month or a full
// date, optionally with a time suffix. Stricter than a bare Date.parse()
// success (which also accepts a plain year, or other coincidentally
// parseable numeric strings), while still accepting a monthly aggregation
// grouped by date_trunc('month', ...) that comes back as "2024-01" rather
// than "2024-01-01" — especially once federation widens it to varchar.
function looksLikeDate(v: unknown): boolean {
  return typeof v === "string" && /^\d{4}-\d{2}(-\d{2})?/.test(v);
}

export function classifyColumns(result: QueryResult): Record<string, ColumnRole> {
  const roles: Record<string, ColumnRole> = {};
  const sample = result.rows.slice(0, 200);
  for (const col of result.columns) {
    const excludeFromNumeric = ID_COLUMN.test(col.name) || NON_MEASURE_COLUMN.test(col.name);
    if (!excludeFromNumeric && TEMPORAL_TYPES.test(col.type)) {
      roles[col.name] = "temporal";
      continue;
    }
    if (!excludeFromNumeric && NUMERIC_TYPES.test(col.type)) {
      roles[col.name] = "numeric";
      continue;
    }
    const values = sample.map((r) => r[col.name]).filter((v) => v != null);
    if (values.length === 0) {
      roles[col.name] = "other";
      continue;
    }
    // values may arrive as strings (bigint/numeric serialization, or a
    // federated/DuckDB column widened from mixed source types) — sniff them.
    if (
      !excludeFromNumeric &&
      values.every((v) => typeof v === "number" || (typeof v === "string" && v !== "" && !isNaN(Number(v))))
    ) {
      roles[col.name] = "numeric";
      continue;
    }
    if (
      values.every((v) => looksLikeDate(v) || (typeof v === "string" && !isNaN(Date.parse(v)))) &&
      values.some(looksLikeDate)
    ) {
      roles[col.name] = "temporal";
      continue;
    }
    const distinct = new Set(values.map(String)).size;
    roles[col.name] = distinct <= Math.max(20, values.length * 0.5) ? "categorical" : "other";
  }
  return roles;
}

export function suggestCharts(result: QueryResult): Suggestion[] {
  const roles = classifyColumns(result);
  const names = result.columns.map((c) => c.name);
  const temporal = names.filter((n) => roles[n] === "temporal");
  const numeric = names.filter((n) => roles[n] === "numeric");
  const categorical = names.filter((n) => roles[n] === "categorical");
  const out: Suggestion[] = [];

  if (result.rows.length === 1 && numeric.length === 1) {
    out.push({ chartType: "stat", xField: null, yFields: [numeric[0]], seriesField: null, reason: "single value" });
  }

  const pushTimeSeries = () => {
    if (temporal.length === 0 || numeric.length === 0) return;
    out.push({
      chartType: "line",
      xField: temporal[0],
      yFields: numeric.slice(0, 4),
      seriesField: categorical[0] && numeric.length === 1 ? categorical[0] : null,
      reason: "time + numeric → time series",
    });
    out.push({
      chartType: "area",
      xField: temporal[0],
      yFields: numeric.slice(0, 2),
      seriesField: null,
      reason: "time series (filled)",
    });
  };
  const pushComparison = () => {
    if (categorical.length === 0 || numeric.length === 0) return;
    out.push({
      chartType: "bar",
      xField: categorical[0],
      yFields: numeric.slice(0, 3),
      seriesField: null,
      reason: "categorical + numeric → comparison",
    });
    const distinct = new Set(result.rows.map((r) => String(r[categorical[0]]))).size;
    if (distinct <= 8 && numeric.length >= 1) {
      out.push({
        chartType: "pie",
        xField: categorical[0],
        yFields: [numeric[0]],
        seriesField: null,
        reason: "few categories → share of whole",
      });
    }
  };

  // A categorical column that's ~unique per row (a name/title) identifies a
  // distinct entity per row — e.g. a course listing that happens to have a
  // start-date column isn't a trend over time just because one column is a
  // date; it's "compare these named things," so bar/pie should outrank
  // line/area. A genuine time series has few distinct x values relative to
  // row count instead (one row per day/month, no per-row identity column).
  const hasEntityColumn = categorical.some((c) => {
    const distinct = new Set(result.rows.map((r) => String(r[c]))).size;
    return distinct >= Math.max(2, result.rows.length * 0.8);
  });

  if (hasEntityColumn) {
    pushComparison();
    pushTimeSeries();
  } else {
    pushTimeSeries();
    pushComparison();
  }

  out.push({
    chartType: "table",
    xField: null,
    yFields: [],
    seriesField: null,
    reason: "fallback",
  });
  return out;
}
