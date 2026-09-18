import type { BlockView, ChartType, QueryResult } from "@/lib/types";

export type ColumnRole = "temporal" | "numeric" | "categorical" | "other";

export interface Suggestion {
  view: BlockView;
  reason: string;
}

function chartSuggestion(
  chartType: ChartType,
  xField: string | undefined,
  yFields: string[],
  seriesField: string | undefined,
  reason: string,
): Suggestion {
  return { view: { kind: "chart", chartType, xField, yFields, seriesField, thresholds: null }, reason };
}

const TEMPORAL_TYPES = /date|time/i;
const NUMERIC_TYPES = /int|numeric|double|real|float|decimal|bigint|hugeint|smallint/i;
const ID_COLUMN = /(^|_)id$/i;
const NON_MEASURE_COLUMN = /(^|_)(phone|fax|zip|zipcode|postal|postcode|ssn)(_|$)/i;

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

  const [firstNumeric] = numeric;
  const [firstCategorical] = categorical;
  const [firstName] = names;

  if (result.rows.length === 1 && numeric.length === 1 && firstNumeric) {
    out.push(chartSuggestion("stat", undefined, [firstNumeric], undefined, "single value"));
  }

  const pushTimeSeries = () => {
    if (temporal.length === 0 || numeric.length === 0) return;
    out.push(
      chartSuggestion(
        "line",
        temporal[0],
        numeric.slice(0, 4),
        categorical[0] && numeric.length === 1 ? categorical[0] : undefined,
        "time + numeric → time series",
      ),
    );
    out.push(chartSuggestion("area", temporal[0], numeric.slice(0, 2), undefined, "time series (filled)"));
  };
  const pushComparison = () => {
    if (!firstCategorical || !firstNumeric) return;
    out.push(
      chartSuggestion("bar", firstCategorical, numeric.slice(0, 3), undefined, "categorical + numeric → comparison"),
    );
    const distinct = new Set(result.rows.map((r) => String(r[firstCategorical]))).size;
    if (distinct <= 8) {
      out.push(chartSuggestion("pie", firstCategorical, [firstNumeric], undefined, "few categories → share of whole"));
    }
  };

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

  if (firstCategorical) {
    out.push({
      view: {
        kind: "kanban",
        groupBy: firstCategorical,
        titleField: names.find((n) => n !== firstCategorical) ?? firstName ?? null,
        keyField: firstName ?? null,
      },
      reason: "categorical field exists for grouping",
    });
  }

  const imageCol = names.find((n) => {
    const nl = n.toLowerCase();
    return (
      nl.includes("image") || nl.includes("avatar") || nl.includes("url") || nl.includes("photo") || nl.includes("pic")
    );
  });
  if (imageCol && firstCategorical) {
    const titleCol = firstCategorical;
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

  if (result.rows.length === 1) {
    out.push({
      view: { kind: "record", titleField: undefined, subtitleField: undefined, imageField: undefined },
      reason: "view details of a single record",
    });
  }

  out.push({ view: { kind: "table", columns: null }, reason: "fallback" });
  return out;
}
