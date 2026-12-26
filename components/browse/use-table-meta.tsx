"use client";

import { range } from "@/lib/utils";
import type { ColumnTarget } from "./hooks";
import { config } from "@/config/client";
import { schemaMetaKey, tableDetailKey } from "@/lib/query-keys";
import { useMemo, type ReactNode } from "react";
import { request } from "@/lib/request";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Mail, Star } from "lucide-react";
import type {
  CatalogColumn,
  CatalogTable,
  ColumnOptionEntry,
  Relation,
  RelationEnd,
  CatalogResponse,
  DBEngine,
  TableInfo,
} from "@/lib/types";
import { humanize, optionLabelFor, type Widget } from "@/lib/introspect/heuristics";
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
import { useConnection, useConnectionNames, type ConnectionOption } from "@/components/connections/hooks";

export type { CatalogResponse } from "@/lib/types";

export interface ColumnMeta {
  col: CatalogColumn;
  label: string;
  widget: Widget;
  hidden: boolean;
  hiddenInGrid: boolean;
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
  help: string | null;
  options: ColumnOptionEntry[] | null;
  ref: ColumnTarget | null;
  required: boolean;
}

export interface TableMeta {
  connection: string;
  connectionId: string;
  engine: DBEngine;
  schema: string | null;
  table: CatalogTable;
  label: string;
  isView: boolean;
  writable: boolean;
  columns: ColumnMeta[];
  displayColumn: string | null;
  relations: Relation[];
  connectionNames: ReadonlyMap<string, string>;
  updatedAtColumn: string | null;
  hasRealKey: boolean;
}

interface CellDisplay {
  text: string;
  muted: boolean;
  icon?: ReactNode;
}

export function buildTableMeta(
  conn: ConnectionOption,
  schemaMeta: CatalogResponse,
  table: CatalogTable,
  otherNames: ReadonlyMap<string, string>,
): TableMeta {
  const { schema } = schemaMeta;
  const connectionNames = new Map([...otherNames, [conn.id, conn.name]]);
  const isThisTable = (end: RelationEnd) => end.connectionId === conn.id && end.schema === schema && end.table === table.name;
  const relations = schemaMeta.relations.filter((r) => isThisTable(r.from) || isThisTable(r.to));
  const outgoing = relations
    .filter((r) => isThisTable(r.from))
    .toSorted((a, b) => Number(a.virtualId !== null) - Number(b.virtualId !== null));

  const columns = table.columns.map((col): ColumnMeta => {
    const link = outgoing.find((r) => r.from.columns[0] === col.name && (r.from.columns.length === 1 || r.virtualId !== null));
    const linkConnection = link && connectionNames.get(link.to.connectionId);
    return {
      col,
      label: col.label || humanize(col.name),
      widget: col.widget,
      hidden: col.hidden,
      hiddenInGrid: col.hiddenInGrid,
      showOnCard: col.showOnCard,
      readonly: col.readonly,
      redacted: col.redacted,
      help: col.help,
      options: col.options,
      ref:
        link?.to.columns[0] && linkConnection
          ? { connection: linkConnection, schema: link.to.schema, table: link.to.table, column: link.to.columns[0] }
          : null,
      required: col.required,
    };
  });

  return {
    connection: conn.name,
    connectionId: conn.id,
    engine: conn.engine,
    schema,
    table,
    label: table.label || humanize(table.name),
    isView: table.kind === "view",
    writable: conn.canWrite && table.kind !== "view",
    columns,
    hasRealKey: table.hasRealKey,
    displayColumn: table.displayColumn,
    relations,
    connectionNames,
    updatedAtColumn: table.updatedAtColumn,
  };
}

export function useSchemaMeta(connection: string | undefined, requestedSchema: string | null | undefined) {
  const schema = requestedSchema || null;
  const {
    data: schemaMeta,
    isLoading,
    error,
  } = useQuery<CatalogResponse>({
    queryKey: schemaMetaKey(connection, schema),
    queryFn: ({ signal }) =>
      request<CatalogResponse>(`/api/catalog/${encodeURIComponent(connection!)}`, {
        params: { schema },
        signal,
      }),
    enabled: !!connection,
    staleTime: config.SCHEMA_META_STALE_TIME,
  });
  return { schemaMeta, isLoading, error };
}

export function useTableDetail(meta: TableMeta | null | undefined) {
  const { data, isLoading, error } = useQuery<TableInfo>({
    queryKey: tableDetailKey(meta?.connection ?? "", meta?.schema ?? null, meta?.table.name ?? ""),
    queryFn: ({ signal }) =>
      request<TableInfo>(`/api/catalog/${encodeURIComponent(meta!.connection)}/table`, {
        params: { schema: meta!.schema, table: meta!.table.name },
        signal,
      }),
    enabled: !!meta,
    staleTime: config.SCHEMA_META_STALE_TIME,
  });
  return { detail: data, isLoading, error };
}

export function useTableMeta(connection: string | undefined, schema: string | null | undefined, table: string | undefined) {
  const { connection: conn, isLoading: connLoading } = useConnection(connection);
  const { schemaMeta, isLoading, error } = useSchemaMeta(connection, schema);
  const otherNames = useConnectionNames(
    [...new Set(schemaMeta?.relations.flatMap((r) => [r.from.connectionId, r.to.connectionId]) ?? [])].filter((id) => id !== conn?.id),
  );

  const meta = useMemo(() => {
    if (!conn || !table || !schemaMeta) return null;
    const tableInfo = schemaMeta.tables.find((t) => t.name === table);
    if (!tableInfo) return null;
    return buildTableMeta(conn, schemaMeta, tableInfo, otherNames);
  }, [conn, table, schemaMeta, otherNames]);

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

export function formatCell(value: unknown, widget?: Widget, options?: ColumnOptionEntry[] | null): CellDisplay {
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
  const optionText = widget === "select" ? optionLabelFor(options ?? null, String(value)) : null;
  if (optionText) return { text: optionText, muted: false };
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
