"use client";

import { range } from "@/lib/utils";
import type { ColumnTarget } from "./hooks";
import { config } from "@/config/client";
import { schemaMetaKey } from "@/lib/query-keys";
import { useMemo, type ReactNode } from "react";
import { request } from "@/lib/request";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Mail, Star } from "lucide-react";
import type { TableInfo, ResolvedVirtualFk, TableOverride, ColumnInfo, SchemaDetail, DbEngine } from "@/lib/types";
import {
  findUpdatedAtColumn,
  guessWidget,
  guessReadonly,
  guessRedacted,
  guessDisplayColumn,
  resolveOptions,
  humanize,
  isArrayColumn,
  promoteColumns,
  type Widget,
} from "@/lib/introspect/heuristics";
import { vfkMatchesSource, resolveToSchema, vfkDisplayColumn, vfkTargetColumn } from "@/lib/introspect/virtual-fk";
import { resolveTableOverride, resolveColumnOverrides } from "@/lib/introspect/overrides";
import { toBoolean, getLocalCurrency } from "@/lib/data/widgets";
import { splitDateAndTime } from "@/lib/date";
import { CurrencyCell } from "./currency-cell";
import { PercentCell } from "./percent-cell";
import { MarkdownCell } from "./markdown-cell";
import { AvatarCell } from "./avatar-cell";
import { TimezoneCell } from "./timezone-cell";
import { ImageCell } from "./image-cell";
import { TagCell } from "./tag-cell";
import { parseCsvLine } from "@/lib/csv";
import { BooleanValue, isBooleanField } from "./boolean-value";
import { NullValue } from "./null-value";
import { useConnection, type ConnectionOption } from "@/components/connections/hooks";

export type { SchemaDetail } from "@/lib/types";

export interface ColumnMeta {
  col: ColumnInfo;
  label: string;
  widget: Widget;
  hidden: boolean;
  hiddenInGrid: boolean;
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
  help: string | null;
  options: string[] | null;
  optionLabels: Record<string, string> | null;
  ref: ColumnTarget | null;
  required: boolean;
}

export interface TableMeta {
  connection: string;
  connectionId: string;
  engine: DbEngine;
  schema: string | undefined;
  resolvedSchema: string;
  table: TableInfo;
  label: string;
  isView: boolean;
  writable: boolean;
  columns: ColumnMeta[];
  displayColumn: string | null;
  tableOverride: TableOverride | null;
  virtualFks: ResolvedVirtualFk[];
  updatedAtColumn: string | null;
  hasRealKey: boolean;
}

interface CellDisplay {
  text: string;
  muted: boolean;
  icon?: ReactNode;
}

export function buildTableMeta(conn: ConnectionOption, schemaMeta: SchemaDetail, tableName: string, rawTable: TableInfo): TableMeta | null {
  if (!rawTable) return null;
  const connection = conn.name;

  const schema = schemaMeta.name;
  const tOverride = resolveTableOverride(schemaMeta.tableOverrides, conn.id, schema, tableName);
  const cOverrides = resolveColumnOverrides(schemaMeta.columnOverrides, conn.id, schema, tableName);
  const vfks = schemaMeta.virtualFks.filter((v) => vfkMatchesSource(v, conn.id, schema, tableName));

  const hasSchema = conn.hasSchemas;

  const table = promoteColumns(rawTable, cOverrides);

  function toColumnMeta(col: ColumnInfo): ColumnMeta {
    const o = cOverrides.find((x) => x.column === col.name);
    const baseWidget = guessWidget(table, col);
    let widget = (o?.widget as Widget) || (o?.options?.length ? "select" : baseWidget);
    if (conn.engine === "mongo" && widget === "textarea") widget = "text";
    if (conn.engine !== "mongo" && widget === "tag" && !isArrayColumn(col)) widget = "csv";
    const realFk = table.foreignKeys.find((fk) => fk.columns.length === 1 && fk.columns[0] === col.name);
    const realFkColumn = realFk?.referencedColumns[0];
    const vfk = vfks.find((v) => vfkDisplayColumn(v) === col.name);
    const vfkColumn = vfk ? vfkTargetColumn(vfk) : undefined;
    const ref =
      realFk && realFkColumn
        ? {
            connection,
            schema: hasSchema ? realFk.referencedSchema : undefined,
            table: realFk.referencedTable,
            column: realFkColumn,
          }
        : vfk && vfkColumn
          ? {
              connection: vfk.toConnectionName,
              schema: vfk.toHasSchemas ? resolveToSchema(vfk, schema) : undefined,
              table: vfk.toTable,
              column: vfkColumn,
            }
          : null;
    const { options, optionLabels } = resolveOptions(table, col, o?.options);
    return {
      col,
      label: o?.label || humanize(col.name),
      widget,
      hidden: o?.hidden ?? false,
      hiddenInGrid: o?.hiddenInGrid ?? false,
      showOnCard: o?.showOnCard ?? false,
      readonly: o?.readonly ?? guessReadonly(table, col),
      redacted: o?.redacted ?? guessRedacted(col),
      help: o?.help ?? col.comment,
      options,
      optionLabels,
      ref,
      required: !col.nullable && col.default === null && !col.isGenerated,
    };
  }

  const columns: ColumnMeta[] = table.columns.map(toColumnMeta);

  columns.sort((a, b) => {
    const ao = cOverrides.find((x) => x.column === a.col.name)?.sortOrder;
    const bo = cOverrides.find((x) => x.column === b.col.name)?.sortOrder;
    return (ao ?? a.col.ordinal) - (bo ?? b.col.ordinal);
  });

  const hasRealKey = table.primaryKey.length > 0 || table.uniqueConstraints.length > 0;

  const effectiveTable = tOverride?.primaryKey?.length && !hasRealKey ? { ...table, primaryKey: tOverride.primaryKey } : table;

  return {
    connection,
    connectionId: conn.id,
    engine: conn.engine,
    schema: hasSchema ? schema : undefined,
    resolvedSchema: schema,
    table: effectiveTable,
    label: tOverride?.label || humanize(tableName),
    isView: table.kind === "view",
    writable: conn.canWrite && table.kind !== "view",
    columns,
    hasRealKey,
    displayColumn: tOverride?.displayColumn || guessDisplayColumn(table),
    tableOverride: tOverride,
    virtualFks: vfks,
    updatedAtColumn: findUpdatedAtColumn(table.columns),
  };
}

export function useSchemaMeta(connection: string | undefined, schema: string | undefined) {
  const {
    data: schemaMeta,
    isLoading,
    error,
  } = useQuery<SchemaDetail>({
    queryKey: schemaMetaKey(connection, schema),
    queryFn: ({ signal }) =>
      request<SchemaDetail>(`/api/catalog/${encodeURIComponent(connection!)}`, {
        params: { schema },
        signal,
      }),
    enabled: !!connection,
    staleTime: config.SCHEMA_META_STALE_TIME,
  });
  return { schemaMeta, isLoading, error };
}

export function useTableMeta(connection: string | undefined, schema: string | undefined, table: string | undefined) {
  const { connection: conn, isLoading: connLoading } = useConnection(connection);
  const { schemaMeta, isLoading, error } = useSchemaMeta(connection, schema);

  const meta = useMemo(() => {
    if (!conn || !table || !schemaMeta) return null;
    const tableInfo = schemaMeta.tables.find((t) => t.name === table);
    if (!tableInfo) return null;
    return buildTableMeta(conn, schemaMeta, table, tableInfo);
  }, [conn, table, schemaMeta]);

  return { meta, connection: conn, schemaMeta, isLoading: isLoading || connLoading, error };
}

const INTERVAL_KEYS = new Set(["years", "months", "days", "hours", "minutes", "seconds", "milliseconds"]);
const INTERVAL_SUFFIX: Record<string, string> = {
  years: "y",
  months: "mo",
  days: "d",
  hours: "h",
  minutes: "m",
  seconds: "s",
  milliseconds: "ms",
};

export function formatCell(value: unknown, widget?: Widget, optionLabels?: Record<string, string> | null): CellDisplay {
  if (value === null || value === undefined) return { text: "∅", muted: true, icon: <NullValue /> };

  if (widget === "markdown") {
    return {
      text: String(value),
      muted: false,
      icon: <MarkdownCell value={value} />,
    };
  }
  if (widget === "avatar") {
    return {
      text: String(value),
      muted: false,
      icon: <AvatarCell value={value} />,
    };
  }
  if (widget === "timezone") {
    return {
      text: String(value),
      muted: false,
      icon: <TimezoneCell value={value} />,
    };
  }
  if (widget === "image") {
    return {
      text: String(value),
      muted: false,
      icon: <ImageCell value={value} />,
    };
  }
  if (widget === "tag" || widget === "csv") {
    const tags = widget === "csv" ? parseCsvLine(String(value)) : (value as string[]);
    return {
      text: tags.join(", "),
      muted: false,
      icon: <TagCell value={tags} />,
    };
  }

  if (widget === "percent") {
    return {
      text: `${value}%`,
      muted: false,
      icon: <PercentCell value={value} />,
    };
  }
  if (widget === "rating") {
    const rate = Math.round(Number(value)) || 0;
    const cleanRate = Math.min(5, Math.max(0, rate));
    return {
      text: `${cleanRate}/5`,
      muted: false,
      icon: (
        <span className="flex items-center gap-0.5" title={`${cleanRate}/5 stars`}>
          {range(0, 5).map((idx) => (
            <Star key={idx} className={`size-3 shrink-0 ${idx < cleanRate ? "fill-amber-400 text-amber-400" : "text-muted/40"}`} />
          ))}
        </span>
      ),
    };
  }
  if (widget === "currency") {
    const amount = Number(value);
    let text = String(value);
    if (!isNaN(amount)) {
      try {
        const localCode = getLocalCurrency();
        text = new Intl.NumberFormat(typeof navigator !== "undefined" ? navigator.language : "en-US", {
          style: "currency",
          currency: localCode,
        }).format(amount);
      } catch {
        text = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
      }
    }
    return {
      text,
      muted: false,
      icon: <CurrencyCell value={value} />,
    };
  }
  if (widget === "color") {
    return {
      text: String(value),
      muted: false,
      icon: (
        <span className="flex items-center gap-1.5">
          <span className="size-3 rounded-full border border-black/10 shrink-0" style={{ backgroundColor: String(value) }} />
          <span className="font-mono text-xs">{String(value)}</span>
        </span>
      ),
    };
  }
  if (widget === "url") {
    return {
      text: String(value),
      muted: false,
      icon: (
        <a
          href={String(value)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-primary hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {String(value)}
          <ExternalLink className="size-3 text-muted-foreground shrink-0" />
        </a>
      ),
    };
  }
  if (widget === "email") {
    return {
      text: String(value),
      muted: false,
      icon: (
        <a
          href={`mailto:${String(value)}`}
          className="inline-flex items-center gap-1 text-primary hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {String(value)}
          <Mail className="size-3 text-muted-foreground shrink-0" />
        </a>
      ),
    };
  }
  if (widget === "select" && optionLabels?.[String(value)]) {
    return { text: optionLabels[String(value)] ?? String(value), muted: false };
  }
  if (isBooleanField(widget, value)) {
    const truthy = typeof value === "boolean" ? value : toBoolean(value);
    return { text: String(truthy), muted: !truthy, icon: <BooleanValue value={truthy} /> };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { text: "[]", muted: true };
    const parts = value.map((v) => (v === null || v === undefined ? "∅" : typeof v === "object" ? JSON.stringify(v) : String(v)));
    const text = parts.join(", ");
    return {
      text: text.length > 120 ? text.slice(0, 120) + "…" : text,
      muted: false,
    };
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.type === "Buffer" && Array.isArray(o.data)) {
      return { text: `⬇ ${o.data.length} bytes`, muted: true };
    }
    const keys = Object.keys(o);
    if (keys.length > 0 && keys.every((k) => INTERVAL_KEYS.has(k))) {
      const parts = keys.filter((k) => Number(o[k])).map((k) => `${o[k]}${INTERVAL_SUFFIX[k]}`);
      return { text: parts.length ? parts.join(" ") : "0s", muted: !parts.length };
    }
    return { text: JSON.stringify(value), muted: false };
  }
  const s = String(value);
  if (widget === "datetime" || widget === "date") {
    const [date, time] = splitDateAndTime(s);
    if (date) return { text: time ? `${date} ${time}` : date, muted: false };
  }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}/);
  if (m) return { text: `${m[1]} ${m[2]}`, muted: false };
  return { text: s.length > 120 ? s.slice(0, 120) + "…" : s, muted: false };
}
