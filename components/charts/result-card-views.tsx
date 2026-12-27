"use client";

import type { ChildrenProps } from "@/lib/types";
import { memo, useMemo } from "react";
import { Copy, ExternalLink, CheckCircle2, XCircle, Link2 } from "lucide-react";
import { toast } from "sonner";
import type { GalleryView, QueryResult } from "@/lib/types";
import { copyText } from "@/lib/clipboard";
import { errorMessage } from "@/lib/errors";
import { LazyList } from "@/components/lazy-list";
import { NullValue } from "@/components/browse/null-value";
import { formatCell } from "@/components/browse/use-table-meta";

export interface ResultViewProps {
  result: QueryResult;
  height?: number | string;
  onRowClick?(row: Record<string, unknown>): void;
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

interface TruncationNoticeProps {
  result: QueryResult;
}

function TruncationNotice({ result }: TruncationNoticeProps) {
  if (!result.truncated) return null;
  return (
    <p className="mb-2 text-[11.5px] text-muted-foreground-faint">
      Grouping the first {result.rowCount.toLocaleString()} rows — the query returned more. Narrow it with a WHERE clause or aggregate in
      SQL for a complete picture.
    </p>
  );
}

function KanbanColumn({ children }: ChildrenProps) {
  return <div className="w-56 shrink-0 self-stretch flex flex-col min-h-0 rounded-lg p-2 bg-muted">{children}</div>;
}

const KANBAN_CARD_BASE_HEIGHT = 35;

const KANBAN_FIELD_HEIGHT = 17;

interface KanbanCardProps {
  row: Record<string, unknown>;
  title: string;
  fields: string[];
  onRowClick: ResultViewProps["onRowClick"] | undefined;
}

const KanbanCard = memo(function KanbanCard({ row, title, fields, onRowClick }: KanbanCardProps) {
  return (
    <button
      type="button"
      disabled={!onRowClick}
      onClick={() => onRowClick?.(row)}
      className="panel w-full px-2.5 py-2 text-left text-[12.5px] enabled:hover:ring-1 enabled:hover:ring-inset enabled:hover:ring-primary disabled:cursor-default"
    >
      <span className="block truncate font-medium">{text(row[title]) || <NullValue />}</span>
      {fields.map((name) => (
        <span key={name} className="block truncate text-[11.5px] text-muted-foreground">
          {text(row[name]) || <NullValue />}
        </span>
      ))}
    </button>
  );
});

export interface KanbanResultViewProps extends ResultViewProps {
  groupBy: string;
  titleField: string | undefined;
}

export function KanbanResultView({ result, height, groupBy, titleField, onRowClick }: KanbanResultViewProps) {
  const title = titleField ?? result.columns[0]?.name ?? "";
  const cardFields = result.columns.map((c) => c.name).filter((name) => name !== title && name !== groupBy);

  const groups = useMemo(() => [...Map.groupBy(result.rows, (row) => text(row[groupBy]))], [result.rows, groupBy]);

  if (!result.columns.some((c) => c.name === groupBy)) {
    return <p className="text-[12.5px] py-6 text-center text-muted-foreground-faint">Group-by column “{groupBy}” isn’t in this result.</p>;
  }

  return (
    <div className={`flex flex-col min-h-0 ${height ? "" : "h-full"}`} style={height ? { height } : undefined}>
      <TruncationNotice result={result} />
      <div className="flex-1 min-h-0 flex items-stretch gap-3 overflow-x-auto">
        {groups.map(([value, rows]) => (
          <KanbanColumn key={value}>
            <div className="flex items-center gap-1.5 mb-1.5 px-0.5">
              <span className="text-[12.5px] font-medium truncate">{value || <NullValue />}</span>
              <span className="text-[11px] text-muted-foreground-faint">{rows.length}</span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
              <LazyList
                count={rows.length}
                estimateHeight={KANBAN_CARD_BASE_HEIGHT + cardFields.length * KANBAN_FIELD_HEIGHT}
                gap={6}
                render={(index) => {
                  const row = rows[index];
                  return row && <KanbanCard row={row} title={title} fields={cardFields} onRowClick={onRowClick} />;
                }}
              />
            </div>
          </KanbanColumn>
        ))}
      </div>
    </div>
  );
}

export interface GalleryResultViewProps extends ResultViewProps {
  titleField: string | undefined;
  imageField: string | undefined;
  fields: string[];
}

const DEFAULT_CARD_FIELDS = 3;

export function galleryTitleField(columns: string[], titleField: string | undefined): string {
  return titleField ?? columns[0] ?? "";
}

export function galleryCardFields(columns: string[], view: Pick<GalleryView, "titleField" | "imageField" | "fields">): string[] {
  if (view.fields.length) return view.fields;
  const title = galleryTitleField(columns, view.titleField);
  return columns.filter((name) => name !== title && name !== view.imageField).slice(0, DEFAULT_CARD_FIELDS);
}

interface GalleryCardProps {
  row: Record<string, unknown>;
  title: string;
  imageField: string | undefined;
  fields: string[];
  onRowClick: ResultViewProps["onRowClick"];
}

function GalleryCard({ row, title, imageField, fields, onRowClick }: GalleryCardProps) {
  const image = imageField ? text(row[imageField]) : "";
  return (
    <button
      type="button"
      disabled={!onRowClick}
      onClick={() => onRowClick?.(row)}
      className="panel flex flex-col overflow-hidden text-left enabled:hover:ring-1 enabled:hover:ring-inset enabled:hover:ring-primary disabled:cursor-default"
    >
      {imageField && (
        <div className="h-28 w-full shrink-0 bg-muted">
          {image && <img src={image} alt="" className="h-full w-full object-cover" loading="lazy" />}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-2 p-3">
        <div className="truncate text-[13px] font-medium">{text(row[title]) || <NullValue />}</div>
        {fields.length > 0 && (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11.5px]">
            {fields.map((name) => (
              <div key={name} className="contents">
                <dt className="truncate text-muted-foreground-faint">{name}</dt>
                <dd className="truncate text-muted-foreground">{text(row[name]) || <NullValue />}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </button>
  );
}

export function GalleryResultView({ result, height, titleField, imageField, fields, onRowClick }: GalleryResultViewProps) {
  const columns = result.columns.map((c) => c.name);
  const title = galleryTitleField(columns, titleField);
  const shown = galleryCardFields(columns, { titleField, imageField, fields });

  return (
    <div className={`flex flex-col min-h-0 ${height ? "" : "h-full"}`} style={height ? { height } : undefined}>
      <TruncationNotice result={result} />
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin pr-1 pb-1">
        <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
          {result.rows.map((row, i) => (
            <GalleryCard key={i} row={row} title={title} imageField={imageField} fields={shown} onRowClick={onRowClick} />
          ))}
        </div>
      </div>
    </div>
  );
}

export interface RecordResultViewProps extends ResultViewProps {
  titleField: string | undefined;
  subtitleField: string | undefined;
  imageField: string | undefined;
}

export function RecordResultView({ result, height, titleField, subtitleField, imageField }: RecordResultViewProps) {
  const row = result.rows[0];

  if (!row) {
    return <div className="flex items-center justify-center h-full text-[13px] text-muted-foreground py-12">No records found</div>;
  }

  const handleCopy = async (val: string, label: string) => {
    try {
      await copyText(val);
      toast.success(`Copied ${label} to clipboard`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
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

  const excluded = new Set([titleCol, subtitleCol, imageCol].filter((col): col is string => col !== null));
  const properties = result.columns.filter((c) => !excluded.has(c.name));

  return (
    <div className={`overflow-y-auto scrollbar-thin p-3 ${height ? "" : "h-full"} space-y-5`} style={height ? { height } : undefined}>
      {hasTitle && (
        <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-4 flex items-center gap-4 relative overflow-hidden border-border">
          <div className="absolute -right-10 -top-10 w-32 h-32 rounded-full opacity-10 bg-primary pointer-events-none blur-2xl" />

          {hasImage && imageVal != null && (
            <img src={String(imageVal)} alt="" className="size-12 rounded-lg object-cover shrink-0 border" loading="lazy" />
          )}

          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold truncate leading-tight">{titleVal != null ? String(titleVal) : <NullValue />}</h3>
            {hasSubtitle && subtitleVal != null && (
              <p className="text-[11.5px] text-muted-foreground truncate mt-1">{String(subtitleVal)}</p>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-x-6 gap-y-4 grid-cols-1 sm:grid-cols-2">
        {properties.map((c) => {
          const v = row[c.name];
          const f = formatCell(v);
          const valStr = v == null ? "" : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v);

          const isBoolean = typeof v === "boolean";
          const isUrl = typeof v === "string" && (v.startsWith("http://") || v.startsWith("https://"));
          const isJson = v != null && (typeof v === "object" || (typeof v === "string" && (v.startsWith("{") || v.startsWith("["))));
          const isLongText = typeof v === "string" && v.length > 100;

          return (
            <div
              key={c.name}
              className={`border-b border-border pb-2 min-w-0 group relative flex flex-col justify-between hover:bg-muted/10 px-1.5 transition-colors ${
                isLongText || isJson ? "sm:col-span-2" : ""
              }`}
            >
              <div className="flex items-center justify-between mb-1 select-none">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{c.name}</span>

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
                  <span className={`break-words w-full ${f.muted ? "text-muted-foreground-faint font-normal" : "text-foreground"}`}>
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
