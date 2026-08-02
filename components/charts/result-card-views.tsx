"use client";

// Kanban and gallery renderings of a *query result*, for page blocks.
//
// These are not the browse UI's kanban/gallery (components/browse/), and
// can't be: those take a TableMeta — a real table with a primary key, foreign
// keys, indexes and overrides — and push grouping into SQL via listGroupedRows
// so each column/day is fetched on demand. A block has an arbitrary result
// set: no PK (so no row identity, no opening a record), no indexes (so no
// affordable server-side grouping), and a row count already capped at
// MAX_RESULT_ROWS.
//
// So these group client-side over the rows that came back. That is a genuinely
// different thing from grouping a table, and the difference is visible when
// the result was truncated: TruncationNotice says so on the block rather than
// letting a partial grouping read as complete.
import { useMemo } from "react";
import type { QueryResult } from "@/lib/types";
import { NullValue } from "@/components/browse/null-value";

export interface ResultViewProps {
  result: QueryResult;
  height: number;
  onRowClick?: (row: Record<string, unknown>) => void;
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

/**
 * Shown whenever the underlying query hit the row cap.
 *
 * A grouped view over a truncated result is "the first N rows, grouped" — not
 * the whole picture. Saying so is the difference between a partial answer and
 * a wrong one.
 */
function TruncationNotice({ result }: { result: QueryResult }) {
  if (!result.truncated) return null;
  return (
    <p className="mb-2 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
      Grouping the first {result.rowCount.toLocaleString()} rows — the query returned more. Narrow it with a WHERE
      clause or aggregate in SQL for a complete picture.
    </p>
  );
}

export interface KanbanResultViewProps extends ResultViewProps {
  groupBy: string;
  titleField: string | null;
}

export function KanbanResultView({ result, height, groupBy, titleField, onRowClick }: KanbanResultViewProps) {
  const title = titleField ?? result.columns[0]?.name ?? "";
  // Insertion-ordered, so columns appear in the order the rows arrived rather
  // than alphabetically — for an ORDER BY'd result that's the useful order.
  const groups = useMemo(() => {
    const byValue = new Map<string, Record<string, unknown>[]>();
    for (const row of result.rows) {
      const key = text(row[groupBy]);
      const bucket = byValue.get(key);
      if (bucket) bucket.push(row);
      else byValue.set(key, [row]);
    }
    return [...byValue.entries()];
  }, [result.rows, groupBy]);

  if (!result.columns.some((c) => c.name === groupBy)) {
    return (
      <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
        Group-by column “{groupBy}” isn’t in this result.
      </p>
    );
  }

  return (
    <div className="flex flex-col min-h-0" style={{ height }}>
      <TruncationNotice result={result} />
      <div className="flex-1 min-h-0 flex gap-3 overflow-x-auto">
        {groups.map(([value, rows]) => (
          <div key={value} className="w-56 shrink-0 flex flex-col min-h-0">
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="text-[12.5px] font-medium truncate">{value || <NullValue />}</span>
              <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                {rows.length}
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
              {rows.map((row, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={!onRowClick}
                  onClick={() => onRowClick?.(row)}
                  className="panel w-full px-2.5 py-2 text-left text-[12.5px] enabled:hover:ring-1 enabled:hover:ring-[var(--primary)] disabled:cursor-default"
                >
                  <span className="block truncate">{text(row[title]) || <NullValue />}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface GalleryResultViewProps extends ResultViewProps {
  titleField: string | null;
  imageField: string | null;
  fields: string[];
}

// Columns listed on a card when the block doesn't name any — enough to
// identify a row without turning the card into a table row.
const DEFAULT_CARD_FIELDS = 3;

export function GalleryResultView({
  result,
  height,
  titleField,
  imageField,
  fields,
  onRowClick,
}: GalleryResultViewProps) {
  const title = titleField ?? result.columns[0]?.name ?? "";
  const shown = fields.length
    ? fields
    : result.columns
        .map((c) => c.name)
        .filter((n) => n !== title && n !== imageField)
        .slice(0, DEFAULT_CARD_FIELDS);

  return (
    <div className="flex flex-col min-h-0" style={{ height }}>
      <TruncationNotice result={result} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
          {result.rows.map((row, i) => (
            <button
              key={i}
              type="button"
              disabled={!onRowClick}
              onClick={() => onRowClick?.(row)}
              className="panel p-2.5 text-left enabled:hover:ring-1 enabled:hover:ring-[var(--primary)] disabled:cursor-default"
            >
              {imageField && text(row[imageField]) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={text(row[imageField])}
                  alt=""
                  className="mb-2 h-24 w-full rounded object-cover"
                  loading="lazy"
                />
              )}
              <div className="text-[12.5px] font-medium truncate">{text(row[title]) || <NullValue />}</div>
              {shown.map((name) => (
                <div key={name} className="text-[11.5px] truncate" style={{ color: "var(--muted-foreground)" }}>
                  {text(row[name])}
                </div>
              ))}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
