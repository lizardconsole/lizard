import type { PivotAggregate, PivotView, QueryResult } from "@/lib/types";

const MAX_PIVOT_COLUMNS = 50;

const TOTAL_COLUMN = "Total";

const EMPTY_COLUMN = "∅";

interface Cell {
  sum: number;
  count: number;
  min: number;
  max: number;
}

function emptyCell(): Cell {
  return { sum: 0, count: 0, min: Infinity, max: -Infinity };
}

function add(cell: Cell, value: number) {
  cell.sum += value;
  cell.count += 1;
  cell.min = Math.min(cell.min, value);
  cell.max = Math.max(cell.max, value);
}

function finish(cell: Cell | undefined, aggregate: PivotAggregate): number | null {
  if (!cell || cell.count === 0) return null;
  if (aggregate === "sum") return cell.sum;
  if (aggregate === "count") return cell.count;
  if (aggregate === "avg") return cell.sum / cell.count;
  return aggregate === "min" ? cell.min : cell.max;
}

function cellValue(row: Record<string, unknown>, valueField: string | undefined, aggregate: PivotAggregate): number {
  if (!valueField) return 1;
  const raw = row[valueField];
  if (raw === null || raw === undefined || raw === "") return NaN;
  if (aggregate === "count") return 1;
  return Number(raw);
}

function label(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export function pivotResult(result: QueryResult, { rowField, columnField, valueField, aggregate }: PivotView): QueryResult {
  const columnValues: string[] = [];
  const seenColumns = new Set<string>();
  const cells = new Map<string | null, Map<string, Cell>>();

  for (const row of result.rows) {
    const rowKey = label(row[rowField]);
    const columnKey = columnField ? (label(row[columnField]) ?? EMPTY_COLUMN) : TOTAL_COLUMN;
    if (!seenColumns.has(columnKey)) {
      if (seenColumns.size >= MAX_PIVOT_COLUMNS) continue;
      seenColumns.add(columnKey);
      columnValues.push(columnKey);
    }
    const value = cellValue(row, valueField, aggregate);
    if (!Number.isFinite(value)) continue;

    let byColumn = cells.get(rowKey);
    if (!byColumn) {
      byColumn = new Map();
      cells.set(rowKey, byColumn);
    }
    let cell = byColumn.get(columnKey);
    if (!cell) {
      cell = emptyCell();
      byColumn.set(columnKey, cell);
    }
    add(cell, value);
  }

  const effective = valueField ? aggregate : "count";
  const rows = [...cells].map(([rowKey, byColumn]) => {
    const out: Record<string, unknown> = { [rowField]: rowKey };
    for (const columnKey of columnValues) out[columnKey] = finish(byColumn.get(columnKey), effective);
    return out;
  });

  return {
    ...result,
    columns: [{ name: rowField, type: "text" }, ...columnValues.map((name) => ({ name, type: "numeric" }))],
    rows,
    rowCount: rows.length,
  };
}
