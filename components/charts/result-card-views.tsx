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
import { Copy, ExternalLink, CheckCircle2, XCircle, Link2 } from "lucide-react";
import { toast } from "sonner";
import type { QueryResult } from "@/lib/types";
import { NullValue } from "@/components/browse/null-value";
import { formatCell } from "@/components/browse/use-table-meta";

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

export interface RecordResultViewProps extends ResultViewProps {
  titleField?: string | null;
  subtitleField?: string | null;
  imageField?: string | null;
}

export function RecordResultView({ result, height, titleField, subtitleField, imageField }: RecordResultViewProps) {
  const row = result.rows[0];

  if (!row) {
    return (
      <div className="flex items-center justify-center h-full text-[13px] text-muted-foreground py-12">
        No records found
      </div>
    );
  }

  const handleCopy = (val: string, label: string) => {
    navigator.clipboard.writeText(val);
    toast.success(`Copied ${label} to clipboard`);
  };

  const cols = result.columns.map((c) => c.name);
  const hasTitle = !!titleField && cols.includes(titleField);
  const titleCol = hasTitle ? titleField : null;
  const titleVal = titleCol ? row[titleCol] : null;

  const hasSubtitle = !!subtitleField && cols.includes(subtitleField);
  const subtitleCol = hasSubtitle ? subtitleField : null;
  const subtitleVal = subtitleCol ? row[subtitleCol] : null;

  const hasImage = !!imageField && cols.includes(imageField);
  const imageCol = hasImage ? imageField : null;
  const imageVal = imageCol ? row[imageCol] : null;

  // Set of properties to be excluded from the details grid because they are already visible in the hero block
  const excluded = new Set([titleCol, subtitleCol, imageCol].filter((col): col is string => col !== null));
  const properties = result.columns.filter((c) => !excluded.has(c.name));

  return (
    <div
      className={`overflow-y-auto scrollbar-thin p-3 ${height ? "" : "h-full"} space-y-5`}
      style={height ? { height } : undefined}
    >
      {/* Premium Hero Identity Card */}
      {hasTitle && (
        <div
          className="rounded-xl border bg-card text-card-foreground shadow-sm p-4 flex items-center gap-4 relative overflow-hidden"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="absolute -right-10 -top-10 w-32 h-32 rounded-full opacity-10 bg-primary pointer-events-none blur-2xl" />
          
          {hasImage && imageVal != null && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={String(imageVal)}
              alt=""
              className="size-12 rounded-lg object-cover shrink-0 border"
              loading="lazy"
            />
          )}

          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold truncate leading-tight">
              {titleVal != null ? String(titleVal) : <NullValue />}
            </h3>
            {hasSubtitle && subtitleVal != null && (
              <p className="text-[11.5px] text-muted-foreground truncate mt-1">
                {String(subtitleVal)}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Property Grid (Restored Clean border-b Row Layout) */}
      <div className="grid gap-x-6 gap-y-4 grid-cols-1 sm:grid-cols-2">
        {properties.map((c) => {
          const v = row[c.name];
          const f = formatCell(v);
          const valStr = v == null ? "" : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v);

          const isBoolean = typeof v === "boolean";
          const isUrl = typeof v === "string" && (v.startsWith("http://") || v.startsWith("https://"));
          const isJson =
            v != null &&
            (typeof v === "object" || (typeof v === "string" && (v.startsWith("{") || v.startsWith("["))));
          const isLongText = typeof v === "string" && v.length > 100;

          return (
            <div
              key={c.name}
              className={`border-b pb-2 min-w-0 group relative flex flex-col justify-between hover:bg-muted/10 px-1.5 transition-colors ${
                isLongText || isJson ? "sm:col-span-2" : ""
              }`}
              style={{ borderColor: "var(--border)" }}
            >
              <div className="flex items-center justify-between mb-1 select-none">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {c.name}
                </span>

                {/* Actions on Hover */}
                {v != null && (
                  <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1.5 absolute right-1.5 top-0.5 bg-background/90 backdrop-blur-sm px-1.5 py-0.5 rounded border shadow-sm">
                    <button
                      type="button"
                      onClick={() => handleCopy(valStr, c.name)}
                      title="Copy value"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <Copy className="size-3" />
                    </button>
                    {isUrl && (
                      <a
                        href={v}
                        target="_blank"
                        rel="noreferrer"
                        title="Open link"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="size-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="text-[13px] font-medium min-w-0 flex-1 flex items-center mt-0.5">
                {isBoolean ? (
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                      v ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-red-500/10 text-red-600 dark:text-red-400"
                    }`}
                  >
                    {v ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                    {v ? "True" : "False"}
                  </span>
                ) : isJson ? (
                  <div className="w-full mt-1">
                    <pre className="text-[11px] font-mono p-2 bg-muted rounded-md overflow-x-auto max-h-48 scrollbar-thin whitespace-pre select-text">
                      <code className="text-foreground">{valStr}</code>
                    </pre>
                  </div>
                ) : isUrl ? (
                  <a
                    href={v}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary hover:underline truncate inline-flex items-center gap-1 select-all"
                  >
                    <Link2 className="size-3 shrink-0" />
                    {v}
                  </a>
                ) : (
                  <span
                    className={`break-words w-full ${
                      f.muted ? "text-muted-foreground-faint font-normal" : "text-foreground"
                    }`}
                  >
                    {f.icon ?? f.text}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
