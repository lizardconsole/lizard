import type { Widget } from "@/lib/data/widgets";

export interface WidgetCast {
  type: string;
  expr(column: string): string;
}

const EXCEL_EPOCH = "1899-12-30";
const MICROSECONDS_PER_DAY = 86_400_000_000;
const TRUE_TEXT = "('1', 'true', 'yes', 'y', 't')";
const FALSE_TEXT = "('0', 'false', 'no', 'n', 'f')";

const numberCast: WidgetCast = {
  type: "DOUBLE",
  expr: (column) => `TRY_CAST(${column} AS DOUBLE)`,
};

const dateCast: WidgetCast = {
  type: "DATE",
  expr: (column) =>
    `COALESCE(TRY_CAST(${column} AS DATE), CAST(DATE '${EXCEL_EPOCH}' + CAST(floor(TRY_CAST(${column} AS DOUBLE)) AS INTEGER) AS DATE))`,
};

const datetimeCast: WidgetCast = {
  type: "TIMESTAMP",
  expr: (column) =>
    `COALESCE(TRY_CAST(${column} AS TIMESTAMP), TIMESTAMP '${EXCEL_EPOCH}' + to_microseconds(CAST(round(TRY_CAST(${column} AS DOUBLE) * ${MICROSECONDS_PER_DAY}) AS BIGINT)))`,
};

const toggleCast: WidgetCast = {
  type: "BOOLEAN",
  expr: (column) =>
    `CASE WHEN lower(trim(${column})) IN ${TRUE_TEXT} THEN true WHEN lower(trim(${column})) IN ${FALSE_TEXT} THEN false END`,
};

const CASTS: Partial<Record<Widget, WidgetCast>> = {
  number: numberCast,
  currency: numberCast,
  percent: numberCast,
  rating: numberCast,
  date: dateCast,
  datetime: datetimeCast,
  toggle: toggleCast,
};

export function widgetCast(widget: string): WidgetCast | null {
  return CASTS[widget as Widget] ?? null;
}
