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
import { useMemo, type ReactNode } from "react";
import type { QueryResult } from "@/lib/types";
import { NullValue } from "@/components/browse/null-value";

export interface ResultViewProps {
  result: QueryResult;
  // Omitted means "fill the container": a grid panel has a pixel height derived
  // from its row span, a solo page has a CSS one already.
  height?: number | string;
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

// Column shape follows the browse board (components/browse/kanban-view.tsx) so
// the two read alike: a muted tray, stretched to the board's height rather than
// its own contents.
function KanbanColumn({ children }: { children: ReactNode }) {
  return (
    <div
      className="w-56 shrink-0 self-stretch flex flex-col min-h-0 rounded-lg p-2"
      style={{ background: "var(--muted)" }}
    >
      {children}
    </div>
  );
}

export interface KanbanResultViewProps extends ResultViewProps {
  groupBy: string;
  titleField: string | null;
  // Column identifying a row. Null falls back to position, which renders fine
  // but re-keys every card whenever the result reorders.
  keyField?: string | null;
}

export function KanbanResultView({ result, height, groupBy, titleField, keyField, onRowClick }: KanbanResultViewProps) {
  const title = titleField ?? result.columns[0]?.name ?? "";
  // Everything else the query returned, shown under the title. No picker for
  // it: a block's SELECT is already the field list — anything not worth showing
  // on a card is left out of the query.
  const cardFields = result.columns.map((c) => c.name).filter((name) => name !== title && name !== groupBy);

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
    <div className={`flex flex-col min-h-0 ${height ? "" : "h-full"}`} style={height ? { height } : undefined}>
      <TruncationNotice result={result} />
      <div className="flex-1 min-h-0 flex items-stretch gap-3 overflow-x-auto">
        {groups.map(([value, rows]) => (
          <KanbanColumn key={value}>
            <div className="flex items-center gap-1.5 mb-1.5 px-0.5">
              <span className="text-[12.5px] font-medium truncate">{value || <NullValue />}</span>
              <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                {rows.length}
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
              {rows.map((row, i) => (
                <button
                  key={keyField ? text(row[keyField]) : `${value}:${i}`}
                  type="button"
                  disabled={!onRowClick}
                  onClick={() => onRowClick?.(row)}
                  className="panel w-full px-2.5 py-2 text-left text-[12.5px] enabled:hover:ring-1 enabled:hover:ring-inset enabled:hover:ring-primary disabled:cursor-default"
                >
                  <span className="block truncate font-medium">{text(row[title]) || <NullValue />}</span>
                  {cardFields.map((name) => (
                    <span
                      key={name}
                      className="block truncate text-[11.5px]"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {text(row[name]) || <NullValue />}
                    </span>
                  ))}
                </button>
              ))}
            </div>
          </KanbanColumn>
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
    <div className={`flex flex-col min-h-0 ${height ? "" : "h-full"}`} style={height ? { height } : undefined}>
      <TruncationNotice result={result} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
          {result.rows.map((row, i) => (
            <button
              key={i}
              type="button"
              disabled={!onRowClick}
              onClick={() => onRowClick?.(row)}
              className="panel p-2.5 text-left enabled:hover:ring-1 enabled:hover:ring-inset enabled:hover:ring-primary disabled:cursor-default"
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
