// Chart-type suggestion engine: inspect a query result's columns (types,
// cardinality) and rank sensible chart forms (one-click "Visualize").
import type { BlockView, ChartType, QueryResult } from "@/lib/types";

export type ColumnRole = "temporal" | "numeric" | "categorical" | "other";

export interface Suggestion {
  // A ready-to-use BlockView, not loose chart fields: the fallback suggestion
  // is a *table*, which is no longer a chart type, so a suggestion has to be
  // able to express either kind.
  view: BlockView;
  reason: string;
}

// Every chart suggestion below shares these defaults; only the fields that
// distinguish one form from another are passed in.
function chartSuggestion(
  chartType: ChartType,
  xField: string | null,
  yFields: string[],
  seriesField: string | null,
  reason: string,
): Suggestion {
  return { view: { kind: "chart", chartType, xField, yFields, seriesField, thresholds: null }, reason };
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
    out.push(chartSuggestion("stat", null, [numeric[0]], null, "single value"));
  }

  const pushTimeSeries = () => {
    if (temporal.length === 0 || numeric.length === 0) return;
    out.push(
      chartSuggestion(
        "line",
        temporal[0],
        numeric.slice(0, 4),
        categorical[0] && numeric.length === 1 ? categorical[0] : null,
        "time + numeric → time series",
      ),
    );
    out.push(chartSuggestion("area", temporal[0], numeric.slice(0, 2), null, "time series (filled)"));
  };
  const pushComparison = () => {
    if (categorical.length === 0 || numeric.length === 0) return;
    out.push(chartSuggestion("bar", categorical[0], numeric.slice(0, 3), null, "categorical + numeric → comparison"));
    const distinct = new Set(result.rows.map((r) => String(r[categorical[0]]))).size;
    if (distinct <= 8 && numeric.length >= 1) {
      out.push(chartSuggestion("pie", categorical[0], [numeric[0]], null, "few categories → share of whole"));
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

  // Suggest Kanban if grouping categories are present
  if (categorical.length >= 1) {
    out.push({
      view: {
        kind: "kanban",
        groupBy: categorical[0],
        titleField: names.find((n) => n !== categorical[0]) ?? names[0],
        keyField: names[0],
      },
      reason: "categorical field exists for grouping",
    });
  }

  // Suggest Gallery if an image column name keyword is matched
  const imageCol = names.find((n) => {
    const nl = n.toLowerCase();
    return (
      nl.includes("image") || nl.includes("avatar") || nl.includes("url") || nl.includes("photo") || nl.includes("pic")
    );
  });
  if (imageCol && categorical.length >= 1) {
    const titleCol = categorical[0];
    out.push({
      view: {
        kind: "gallery",
        titleField: titleCol,
        imageField: imageCol,
        fields: names.filter((n) => n !== titleCol && n !== imageCol).slice(0, 3),
      },
      reason: "image column detected",
    });
  }

  // Details is a property sheet for one record — only makes sense when the
  // result actually is a single row, unlike the other views above.
  if (result.rows.length === 1) {
    out.push({ view: { kind: "record" }, reason: "view details of a single record" });
  }

  // Always last, always present: any result can be shown as its own rows.
  out.push({ view: { kind: "table", columns: null }, reason: "fallback" });
  return out;
}
