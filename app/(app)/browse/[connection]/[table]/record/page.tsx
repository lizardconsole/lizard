"use client";

import { Suspense, useMemo, useState } from "react";
import { z } from "zod";
import { createQuerySchema } from "@/hooks/query-schema";
import { Link } from "@/components/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTableMeta, formatCell, type TableMeta, type ColumnMeta } from "@/components/browse/use-table-meta";
import { invalidateRows, invalidateRecord, recordQueryKey } from "@/components/browse/data-queries";
import { dataApiUrl } from "@/components/browse/data-api";
import type { FkLabels } from "@/lib/types";
import { fkLabelFor } from "@/lib/data/fk-labels";
import { RedactedValue } from "@/components/browse/redacted-value";
import { NullValue } from "@/components/browse/null-value";
import { RecordComments } from "@/components/browse/record-comments";
import { LinkedRecordsCard } from "@/components/browse/linked-records-card";
import { ReferenceHoverPreview } from "@/components/browse/reference-hover-preview";
import { DataGrid } from "@/components/browse/data-grid";
import { JsonView, JsonSyntax } from "@/components/browse/json-view";
import { DocumentTree } from "@/components/browse/document-tree";
import { CopyButton } from "@/components/copy-button";
import { isContainer } from "@/components/browse/bson-value";
import { MediaPreview, type MediaKind } from "@/components/browse/media-preview";
import { ShadowDom } from "@/components/ui/shadow-dom";
import {
  useLiveUpdates,
  useSchemaParam,
  tableHref,
  recordHref,
  recordEditHref,
  recordNewHref,
  type ColumnTarget,
  type TableTarget,
} from "@/components/browse/hooks";
import { useCurrentLocation } from "@/hooks/redirect";
import { humanize, effectiveKey } from "@/lib/introspect/heuristics";
import { SAME_SCHEMA, isPattern, vfkDisplayColumn } from "@/lib/introspect/virtual-fk";
import { Button } from "@/components/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useConfirm } from "@/hooks/alert";
import { widgetIcons, type Widget } from "@/lib/data/widgets";
import { BooleanValue, isBooleanField } from "@/components/browse/boolean-value";
import { Check, CalendarDays, Link2, Copy, Maximize2, MoreVertical, Pencil, Plus, Download, ArrowUpRight, Settings } from "lucide-react";
import { DialogRoot as Dialog, DialogContent, DialogTitle } from "@/components/dialog";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { request } from "@/lib/request";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ExportDialog } from "@/components/export-dialog";
import { Content } from "@/components/content";
import { config } from "@/config/client";
import { cn } from "@/lib/utils";
import { useCopy } from "@/hooks/copy";
import { usePermission } from "@/hooks/permission";
import { resolveColumnOverrides } from "@/lib/introspect/overrides";
import type { ColumnOverride } from "@/lib/types";
import { ColumnSettingsDialog } from "@/components/browse/column-settings-dialog";
import { parseCsvLine } from "@/lib/csv";
import { useConnectionTableParams } from "../hooks";

interface RecordResponse {
  row: Record<string, unknown>;
  fkLabels: FkLabels;
}

interface RelatedRowsResponse {
  rows: Record<string, unknown>[];
  total: number | null;
  fkLabels: FkLabels;
}

const useExpandQuery = createQuerySchema({ expand: z.string().nullable().default(null) });

interface ManyToManyRelation {
  connection: string;
  junctionSchema: string | undefined;
  junctionTable: string;
  selfFkColumn: string;
  otherFkColumn: string;
  otherSchema: string | undefined;
  otherTable: string;
}

interface RelationConstant {
  toColumn: string;
  side?: "source" | "target";
  value: string;
}

interface HasManyRelation extends TableTarget {
  fkColumn: string;
  sourceConstants?: RelationConstant[];
}

interface RelatedMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick?(): void;
  href?: string;
  danger?: boolean;
}

interface RelatedCardProps {
  title: string;
  subtitle?: string;
  menu?: RelatedMenuItem[];
  expandKey: string;
  children: React.ReactNode;
}

function RelatedCard({ title, subtitle, menu, expandKey, children }: RelatedCardProps) {
  const [{ expand }, setExpand] = useExpandQuery();
  const expanded = expand === expandKey;
  return (
    <Card className="p-4 min-w-0">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-[13.5px] font-semibold truncate">{title}</span>
        {subtitle && (
          <span className="tag code" style={{ fontSize: 10 }}>
            {subtitle}
          </span>
        )}
        <span className="flex-1" />
        <Button variant="ghost" size="icon-sm" title="Enlarge" onClick={() => setExpand({ expand: expandKey })}>
          <Maximize2 className="size-3.5" />
        </Button>
        {menu && menu.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More options" />}>
              <MoreVertical className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {menu.map((m) => (
                <DropdownMenuItem
                  key={m.label}
                  variant={m.danger ? "destructive" : "default"}
                  render={m.href ? <Link href={m.href} /> : undefined}
                  onClick={m.href ? undefined : m.onClick}
                >
                  {m.icon}
                  {m.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {children}
      <Dialog open={expanded} onOpenChange={(o) => setExpand({ expand: o ? expandKey : null })}>
        <DialogContent
          resizable
          width="min(90vw, 1100px)"
          height="min(60vh, 640px)"
          className="flex flex-col gap-0 rounded-xl"
          style={{ background: "var(--card)" }}
        >
          <div className="flex items-center gap-2 mb-4 pr-6">
            <DialogTitle className="text-[16px] font-semibold">{title}</DialogTitle>
            {subtitle && (
              <span className="tag code" style={{ fontSize: 10 }}>
                {subtitle}
              </span>
            )}
          </div>
          <div className="flex-1 min-h-0 overflow-auto scrollbar-thin pr-1 text-[13.5px]">{children}</div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const WIDE_WIDGETS = new Set<Widget>(["textarea", "markdown", "tag", "array", "json"]);
const NUMERIC_WIDGETS = new Set<Widget>(["number", "currency", "percent", "range"]);

interface CopyValueButtonProps {
  text: string;
}

function CopyValueButton({ text }: CopyValueButtonProps) {
  const [copyState, copy] = useCopy({ resetMs: 1200 });
  return (
    <button
      type="button"
      title="Copy value"
      className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
      onClick={() => copy(text)}
    >
      {copyState === copy.state.Copied ? <Check className="size-3" /> : <Copy className="size-3" />}
    </button>
  );
}

function parseJsonFieldValue(value: unknown): unknown {
  if (typeof value === "string" && value.trim() !== "") {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

interface JsonExpandButtonProps {
  cm: TableMeta["columns"][number];
  value: unknown;
}

function JsonExpandButton({ cm, value }: JsonExpandButtonProps) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  const parsed = parseJsonFieldValue(value);
  const pretty = JSON.stringify(parsed, null, 2);
  return (
    <>
      <button
        type="button"
        title="View JSON"
        className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
        onClick={() => setOpen(true)}
      >
        <Maximize2 className="size-3" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          resizable
          width="min(90vw, 1100px)"
          height="min(60vh, 640px)"
          className="flex flex-col gap-0 rounded-xl"
          style={{ background: "var(--card)" }}
        >
          <div className="flex items-center gap-2 mb-4 pr-6">
            <DialogTitle className="text-[16px] font-semibold">{cm.label}</DialogTitle>
            <span className="tag code" style={{ fontSize: 10 }}>
              json
            </span>
            <span className="flex-1" />
            <ButtonGroup>
              <CopyButton text={pretty} />
              <Button variant="secondary" size="sm" onClick={() => setRaw((r) => !r)}>
                {raw ? "Show structured" : "Show raw JSON"}
              </Button>
            </ButtonGroup>
          </div>
          <div className="flex-1 min-h-0 overflow-auto scrollbar-thin pr-1 text-[13.5px]">
            {raw ? (
              <pre className="code text-[12px] whitespace-pre-wrap" style={{ color: "var(--foreground)" }}>
                <JsonSyntax text={pretty} />
              </pre>
            ) : isContainer(parsed, false) ? (
              <div className="font-mono text-[12.5px]">
                <DocumentTree value={parsed} expandAll />
              </div>
            ) : (
              <JsonView value={parsed} />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface FieldValueProps {
  cm: TableMeta["columns"][number];
  value: unknown;
  label: string | undefined;
  isMedia: boolean;
  wide: boolean;
  emphasize?: boolean;
}

function FieldValue({ cm, value, label, isMedia, wide, emphasize }: FieldValueProps) {
  const size = emphasize ? "text-[15px]" : "text-[13px]";
  if (cm.redacted) return <RedactedValue value={value} />;

  if (isMedia) {
    return (
      <MediaPreview
        kind={cm.widget as MediaKind}
        value={value as string}
        className={cm.widget === "audio" ? "w-full" : "h-16 rounded border object-cover"}
      />
    );
  }

  const f = formatCell(value, cm.widget, cm.optionLabels);
  const fullText = typeof value === "string" ? value : f.text;

  if (label && cm.ref) {
    return (
      <ReferenceHoverPreview target={cm.ref} value={value}>
        <span className={`${size} wrap-break-word cursor-default ${emphasize ? "font-semibold" : ""}`}>
          {label}{" "}
          <span className="tag code" style={{ fontSize: 10 }}>
            {String(value)}
          </span>
        </span>
      </ReferenceHoverPreview>
    );
  }

  if (value == null) {
    return <NullValue className="text-[13px]" />;
  }

  if (cm.widget === "json") {
    const parsed = parseJsonFieldValue(value);
    return (
      <div className="max-h-56 overflow-auto scrollbar-thin font-mono text-[12.5px]">
        {isContainer(parsed, false) ? <DocumentTree value={parsed} expandAll={false} /> : <JsonView value={parsed} />}
      </div>
    );
  }

  if (cm.widget === "csv") {
    return (
      <div className="max-h-56 overflow-auto scrollbar-thin font-mono text-[12.5px]">
        <DocumentTree value={parseCsvLine(String(value))} expandAll={false} />
      </div>
    );
  }

  if (isBooleanField(cm.widget, value)) {
    return <BooleanValue value={!f.muted} variant="pill" className="mt-0.5" />;
  }

  if (cm.widget === "select") {
    return (
      <Badge variant="secondary" className="mt-0.5 max-w-full truncate">
        {f.text}
      </Badge>
    );
  }

  if ((cm.widget === "date" || cm.widget === "datetime") && !f.icon) {
    return (
      <div className={`flex items-center gap-1.5 tabular-nums ${size}`}>
        <CalendarDays className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
        {f.text}
      </div>
    );
  }

  if (wide && !f.icon && cm.widget === "textarea") {
    return <Content className="text-[13px] rounded-md px-2.5 py-1.5">{fullText}</Content>;
  }
  if (wide && !f.icon) {
    return <div className="text-[13px] whitespace-pre-wrap wrap-break-word rounded-md px-2.5 py-1.5">{fullText}</div>;
  }
  if (wide && f.icon) {
    return cm.widget === "markdown" ? (
      <div className="text-[13px]">{f.icon}</div>
    ) : (
      <div className="text-[13px] flex flex-wrap gap-1">{f.icon}</div>
    );
  }

  if (NUMERIC_WIDGETS.has(cm.widget)) {
    return (
      <div className={`${emphasize ? "text-[15px]" : "text-[13.5px]"} font-medium tabular-nums truncate`} title={f.text}>
        {f.icon ?? f.text}
      </div>
    );
  }

  return (
    <div
      className={`${size} wrap-break-word ${emphasize ? "font-medium" : ""}`}
      style={{ color: f.muted ? "var(--muted-foreground-faint)" : "var(--foreground)" }}
    >
      {f.icon ?? fullText}
    </div>
  );
}

const MEDIA_WIDGETS = new Set<Widget>(["image", "video", "audio"]);
const WIDE_TEXT_LENGTH = 64;

function isMediaValue(cm: ColumnMeta, value: unknown): boolean {
  return MEDIA_WIDGETS.has(cm.widget) && typeof value === "string" && value !== "";
}

function isWideField(cm: ColumnMeta, value: unknown): boolean {
  if (WIDE_WIDGETS.has(cm.widget)) return true;
  if (value == null || typeof value === "boolean") return false;
  const f = formatCell(value, cm.widget, cm.optionLabels);
  return !f.icon && f.text.length > WIDE_TEXT_LENGTH;
}

function copyTextOf(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

interface FieldProps {
  cm: ColumnMeta;
  row: Record<string, unknown>;
  fkLabels: FkLabels;
  isKey: boolean;
  onSettings?: (() => void) | undefined;
}

function Field({ cm, row, fkLabels, isKey, onSettings }: FieldProps) {
  const value = row[cm.col.name];
  const label = cm.ref && value != null ? fkLabelFor(fkLabels, cm.col.name, row) : undefined;
  const isMedia = isMediaValue(cm, value);
  const wide = !label && !isMedia && isWideField(cm, value);
  const Icon = cm.ref ? Link2 : widgetIcons[cm.widget];
  const copyText = copyTextOf(value);

  return (
    <div
      data-name={cm.col.name}
      data-type={cm.col.udtName}
      className={`group min-w-0 border-b py-2.5 ${wide ? "sm:col-span-2" : ""}`}
      style={{ borderColor: "var(--border)" }}
    >
      <div
        className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide mb-1"
        style={{ color: isKey ? "var(--foreground)" : "var(--muted-foreground-faint)" }}
      >
        <Icon className="size-3 shrink-0" />
        <span className="truncate">{cm.label}</span>
        {isKey && (
          <span className="tag code" style={{ fontSize: 9 }}>
            key
          </span>
        )}
        {(copyText || cm.widget === "json" || onSettings) && (
          <span className="ml-auto flex items-center gap-0.5">
            {cm.widget === "json" && value != null && <JsonExpandButton cm={cm} value={value} />}
            {copyText && <CopyValueButton text={copyText} />}
            {onSettings && (
              <button
                type="button"
                title="Column settings"
                className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                onClick={onSettings}
              >
                <Settings className="size-3" />
              </button>
            )}
          </span>
        )}
      </div>
      <FieldValue cm={cm} value={value} label={label} isMedia={isMedia} wide={wide} emphasize={isKey} />
    </div>
  );
}

interface FieldListProps {
  meta: TableMeta;
  row: Record<string, unknown>;
  fkLabels: FkLabels;
  columnOverrides?: ColumnOverride[] | undefined;
}

function FieldList({ meta, row, fkLabels, columnOverrides }: FieldListProps) {
  const permission = usePermission();
  const [settingsFor, setSettingsFor] = useState<ColumnMeta | null>(null);
  const configurable = !!columnOverrides && permission.canManage;
  const cols = meta.columns.filter((c) => !c.hidden && c.widget !== "html");
  const keyNames = new Set([meta.displayColumn, ...effectiveKey(meta.table)].filter(Boolean) as string[]);
  const ordered = cols.toSorted((a, b) => Number(keyNames.has(b.col.name)) - Number(keyNames.has(a.col.name)));
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
      {ordered.map((cm) => (
        <Field
          key={cm.col.name}
          cm={cm}
          row={row}
          fkLabels={fkLabels}
          isKey={keyNames.has(cm.col.name)}
          onSettings={configurable ? () => setSettingsFor(cm) : undefined}
        />
      ))}
      {settingsFor && (
        <ColumnSettingsDialog
          meta={meta}
          column={settingsFor}
          override={columnOverrides?.find((o) => o.column === settingsFor.col.name)}
          onClose={() => setSettingsFor(null)}
        />
      )}
    </div>
  );
}

interface HtmlCardProps {
  meta: TableMeta;
  row: Record<string, unknown>;
  pk: Record<string, unknown>;
  column: string;
}

function HtmlCard({ meta, row, pk, column }: HtmlCardProps) {
  const qc = useQueryClient();
  const stored = row[column];
  const value = typeof stored === "string" ? stored : stored == null ? "" : String(stored);
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState(false);
  const [text, setText] = useState(value);
  const [err, setErr] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      await request.patch(dataApiUrl({ connection: meta.connection, table: meta.table.name, path: "row", schema: meta.schema }), {
        pk,
        data: { [column]: text === "" ? null : text },
      });
    },
    onSuccess: () => {
      setEditing(false);
      setErr(null);
      invalidateRecord(qc);
      invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
    },
    onError: (e: Error) => setErr(e.message),
  });

  const cm = meta.columns.find((c) => c.col.name === column);
  return (
    <RelatedCard
      title={cm?.label ?? humanize(column)}
      subtitle="html"
      expandKey={`html:${column}`}
      menu={[
        ...(value ? [{ label: raw ? "Show rendered" : "Show HTML source", onClick: () => setRaw((r) => !r) }] : []),
        ...(meta.writable
          ? [
              editing
                ? {
                    label: "Cancel editing",
                    onClick: () => {
                      setEditing(false);
                      setText(value);
                      setErr(null);
                    },
                  }
                : {
                    label: "Edit HTML",
                    icon: <Pencil className="size-3.5" />,
                    onClick: () => {
                      setText(value);
                      setEditing(true);
                    },
                  },
            ]
          : []),
      ]}
    >
      {editing ? (
        <>
          <Textarea className="code w-full" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
          {err && (
            <p className="text-[12px] mt-1" style={{ color: "var(--destructive)" }}>
              {err}
            </p>
          )}
          <Button size="sm" className="mt-2" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save HTML"}
          </Button>
        </>
      ) : !value ? (
        <NullValue className="text-[13px]" />
      ) : raw ? (
        <pre className="code text-[12px] whitespace-pre-wrap max-h-96 overflow-auto scrollbar-thin" style={{ color: "var(--foreground)" }}>
          {value}
        </pre>
      ) : (
        <ShadowDom html={value} className="block max-h-96 overflow-auto scrollbar-thin" />
      )}
    </RelatedCard>
  );
}

interface BelongsToCardProps {
  title: string;
  target: ColumnTarget;
  value: unknown;
}

function BelongsToCard({ title, target, value }: BelongsToCardProps) {
  const { meta: targetMeta } = useTableMeta(target.connection, target.schema, target.table);
  const redirect = useCurrentLocation();
  const pk = JSON.stringify({ [target.column]: value });
  const { data, error } = useQuery<RecordResponse>({
    queryKey: ["record", target.connection, target.schema, target.table, String(value)],
    queryFn: async () => {
      return request(
        dataApiUrl({
          connection: target.connection,
          table: target.table,
          path: "row",
          schema: target.schema,
          params: { pk },
        }),
      );
    },
    enabled: value != null && !!targetMeta,
  });

  const targetTable = { connection: target.connection, schema: target.schema, table: target.table };
  const menu: RelatedMenuItem[] = [
    { label: "Open record", icon: <ArrowUpRight className="size-3.5" />, href: recordHref({ ...targetTable, params: { pk } }) },
    { label: "Open table", icon: <ArrowUpRight className="size-3.5" />, href: tableHref(targetTable) },
  ];
  if (data && targetMeta?.writable) {
    menu.unshift({
      label: "Edit record",
      icon: <Pencil className="size-3.5" />,
      href: recordEditHref({ ...targetTable, params: { pk, redirect } }),
    });
  }

  return (
    <RelatedCard
      title={title}
      subtitle={[target.connection, target.schema, target.table].filter(Boolean).join(".")}
      expandKey={`ref:${target.table}.${target.column}`}
      menu={menu}
    >
      {value == null ? (
        <NullValue className="text-[13px]">∅ not linked</NullValue>
      ) : error ? (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {(error as Error).message}
        </p>
      ) : !data || !targetMeta ? (
        <div className="h-16 rounded animate-pulse" style={{ background: "var(--border)" }} />
      ) : (
        <FieldList meta={targetMeta} row={data.row} fkLabels={data.fkLabels} />
      )}
    </RelatedCard>
  );
}

interface SourceConstant {
  toColumn: string;
  value: string;
}

interface HasManySource extends TableTarget {
  sourceConstants?: SourceConstant[];
}

interface HasManyCardProps {
  source: HasManySource;
  fkColumn: string;
  value: unknown;
}

function HasManyCard({ source, fkColumn, value }: HasManyCardProps) {
  const { meta } = useTableMeta(source.connection, source.schema, source.table);
  const router = useRouter();
  const [sort, setSort] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [exporting, setExporting] = useState(false);
  const { data, error } = useQuery<RelatedRowsResponse>({
    queryKey: [
      "related",
      source.connection,
      source.schema,
      source.table,
      fkColumn,
      String(value),
      JSON.stringify(source.sourceConstants || []),
    ],
    queryFn: async () => {
      const filters = JSON.stringify([
        { column: fkColumn, op: "eq", value: String(value) },
        ...(source.sourceConstants || []).map((c) => ({
          column: c.toColumn,
          op: "eq",
          value: c.value,
        })),
      ]);
      return request(
        dataApiUrl({
          connection: source.connection,
          table: source.table,
          schema: source.schema,
          params: { page: "0", pageSize: "8", filters },
        }),
      );
    },
    enabled: value != null && !!meta,
  });

  if (!meta) return null;
  const cols = meta.columns.filter((c) => !c.hidden && c.col.name !== fkColumn);
  const relatedFilters = [
    { column: fkColumn, op: "eq" as const, value: String(value) },
    ...(source.sourceConstants || []).map((c) => ({ column: c.toColumn, op: "eq" as const, value: c.value })),
  ];
  return (
    <>
      <RelatedCard
        title={meta.label}
        subtitle={`${[source.connection, source.schema, source.table].filter(Boolean).join(".")} · via ${fkColumn}`}
        expandKey={`rev:${source.table}.${fkColumn}`}
        menu={[
          ...(config.features.export
            ? [{ label: "Export", icon: <Download className="size-3.5" />, onClick: () => setExporting(true) }]
            : []),
          {
            label: "Open table",
            icon: <ArrowUpRight className="size-3.5" />,
            href: tableHref({ connection: source.connection, schema: source.schema, table: source.table }),
          },
        ]}
      >
        {error ? (
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {(error as Error).message}
          </p>
        ) : !data ? (
          <div className="h-16 rounded animate-pulse" style={{ background: "var(--border)" }} />
        ) : data.rows.length === 0 ? (
          <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
            No related rows.
          </p>
        ) : (
          <>
            <DataGrid
              editHref={undefined}
              viewHref={undefined}
              onSelectionChange={undefined}
              columns={cols}
              rows={data.rows}
              fkLabels={data.fkLabels}
              sort={sort}
              sortDir={sortDir}
              onToggleSort={(col) => {
                if (sort === col) {
                  if (sortDir === "asc") setSortDir("desc");
                  else {
                    setSort(undefined);
                    setSortDir("asc");
                  }
                } else {
                  setSort(col);
                  setSortDir("asc");
                }
              }}
              rowClickable={meta.writable}
              onRowClick={(row) => {
                if (!meta.writable) return;
                const pkObj: Record<string, unknown> = {};
                for (const k of effectiveKey(meta.table)) pkObj[k] = row[k];
                router.push(
                  recordHref({
                    connection: source.connection,
                    schema: source.schema,
                    table: source.table,
                    params: { pk: JSON.stringify(pkObj) },
                  }),
                );
              }}
              maxHeight="calc(100vh - 400px)"
            />
            {data.total != null && data.total > data.rows.length && (
              <p className="text-[12px] mt-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
                showing {data.rows.length} of {data.total}
              </p>
            )}
          </>
        )}
      </RelatedCard>
      {exporting && (
        <ExportDialog
          source={{
            kind: "table",
            meta,
            visibleColumns: undefined,
            currentQuery: { sort, sortDir, filters: relatedFilters, combinator: "and" },
          }}
          onClose={() => setExporting(false)}
        />
      )}
    </>
  );
}

function RecordView() {
  const params = useConnectionTableParams();
  const search = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const schema = useSchemaParam();
  const { meta, schemaMeta } = useTableMeta(params.connection, schema, params.table);
  const redirect = useCurrentLocation();
  const confirm = useConfirm({ description: "This can't be undone." });

  const pk = useMemo(() => {
    try {
      const direct = search.get("pk");
      if (direct) return JSON.parse(direct) as Record<string, unknown>;
      const queryStr = search.get("query") ?? "";
      const inner = new URLSearchParams(queryStr).get("pk");
      return inner ? (JSON.parse(inner) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }, [search]);

  useLiveUpdates({
    connection: params.connection,
    connectionId: meta?.connectionId,
    schema,
    ...(meta?.resolvedSchema !== undefined && { resolvedSchema: meta.resolvedSchema }),
    table: params.table,
    pk,
    enabled: !!meta && Object.keys(pk).length > 0,
  });

  const editHrefFor = (m: TableMeta) =>
    recordEditHref({
      connection: params.connection,
      schema: m.schema,
      table: params.table,
      params: { pk: JSON.stringify(pk), redirect },
    });
  const newHrefFor = (m: TableMeta) => recordNewHref({ connection: params.connection, schema: m.schema, table: params.table, redirect });
  const duplicateHrefFor = (m: TableMeta) =>
    recordNewHref({
      connection: params.connection,
      schema: m.schema,
      table: params.table,
      duplicateFromPk: pk,
      redirect,
    });
  const editHere = () => {
    if (meta) router.push(editHrefFor(meta));
  };
  const duplicateHere = () => {
    if (meta) router.push(duplicateHrefFor(meta));
  };
  const { data, error } = useQuery<RecordResponse>({
    queryKey: recordQueryKey({ connection: params.connection, schema, table: params.table, pk }),
    queryFn: async () => {
      return request(
        dataApiUrl({
          connection: params.connection,
          table: params.table,
          path: "row",
          schema: meta?.schema,
          params: {
            pk: JSON.stringify(pk),
          },
        }),
      );
    },
    enabled: !!meta && Object.keys(pk).length > 0,
  });

  const relations = useMemo(() => {
    if (!meta || !schemaMeta)
      return {
        belongsTo: [],
        hasMany: [] as HasManyRelation[],
        manyToMany: [] as ManyToManyRelation[],
      };
    const concreteSchema = meta.resolvedSchema;
    const currentSchema = meta.schema;

    const belongsTo = meta.columns.filter((c) => c.ref).map((c) => ({ title: c.label, column: c.col.name, target: c.ref! }));
    const manyToMany: ManyToManyRelation[] = [];
    const hasMany: HasManyRelation[] = [];
    if (schemaMeta?.tables) {
      for (const t of schemaMeta.tables) {
        for (const fk of t.foreignKeys) {
          if (
            fk.referencedSchema === concreteSchema &&
            fk.referencedTable === params.table &&
            fk.columns.length === 1 &&
            !(t.name === params.table)
          ) {
            hasMany.push({
              connection: params.connection,
              schema: currentSchema,
              table: t.name,
              fkColumn: fk.columns[0]!,
            });
            const otherFk = t.foreignKeys.find(
              (f) => f !== fk && f.columns.length === 1 && !(f.referencedSchema === concreteSchema && f.referencedTable === params.table),
            );
            if (otherFk) {
              manyToMany.push({
                connection: params.connection,
                junctionSchema: currentSchema,
                junctionTable: t.name,
                selfFkColumn: fk.columns[0]!,
                otherFkColumn: otherFk.columns[0]!,
                otherSchema: currentSchema,
                otherTable: otherFk.referencedTable,
              });
            }
          }
        }
      }
    }
    const thisConnectionId = meta.connectionId;
    for (const v of schemaMeta.virtualFks) {
      if (v.toConnection !== thisConnectionId || v.toTable !== params.table) continue;
      const targetSchemaMatches = v.toSchema === SAME_SCHEMA || v.toSchema === concreteSchema;
      if (!targetSchemaMatches) continue;
      const fromSchema = v.toSchema === SAME_SCHEMA ? concreteSchema : v.fromSchema;
      const fkColumn = vfkDisplayColumn(v);
      if (!fkColumn || isPattern(fromSchema) || isPattern(v.fromTable)) continue;
      hasMany.push({
        connection: v.fromConnectionName,
        schema: v.fromHasSchemas ? fromSchema : undefined,
        table: v.fromTable,
        fkColumn,
        sourceConstants: v.constants.filter((c) => c.side === "source"),
      });
    }
    return { belongsTo, hasMany, manyToMany };
  }, [meta, schemaMeta, params]);

  if (!meta || !schemaMeta)
    return (
      <div className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
        Loading…
      </div>
    );
  if (error)
    return (
      <div className="text-[13px]" style={{ color: "var(--destructive)" }}>
        {(error as Error).message}
      </div>
    );

  const row = data?.row;
  const htmlColumns = meta.columns.filter((c) => c.widget === "html" && !c.hidden);
  const pkText = Object.entries(pk)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
  const recordKey = effectiveKey(meta.table);
  const pkValue = recordKey.length === 1 ? pk[recordKey[0]!] : null;

  async function handleDelete() {
    if (!(await confirm("Delete this record?"))) return;
    await request.del(dataApiUrl({ connection: params.connection, table: params.table, path: "row", schema: meta!.schema }), { pk });

    invalidateRows(qc, { connection: params.connection, schema, table: params.table });
    router.push(tableHref({ connection: params.connection, schema: meta!.schema, table: params.table }));
  }

  return (
    <div className="container">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: params.connection, link: `/browse/${params.connection}` },
          {
            label: meta.label,
            link: tableHref({ connection: params.connection, schema: meta.schema, table: params.table }),
          },
          { label: meta.displayColumn && row ? String(row[meta.displayColumn] ?? pkText) : pkText },
        ]}
      />

      <div className={cn("flex items-center gap-2 min-w-0", meta.writable ? "mb-2" : "mb-5")}>
        <h1 className="text-lg font-semibold truncate">{meta.displayColumn && row ? String(row[meta.displayColumn] ?? pkText) : pkText}</h1>
        <span className="tag code shrink-0">{pkText}</span>
      </div>
      {meta.writable && (
        <div className="flex items-center justify-end gap-2 mb-5 overflow-x-auto scrollbar-thin">
          <ButtonGroup className="shrink-0">
            <Link href={editHrefFor(meta)} render={<Button size="sm" variant="secondary" icon={Pencil} />}>
              Edit
            </Link>
            <Link href={duplicateHrefFor(meta)} render={<Button size="sm" variant="secondary" icon={Copy} />}>
              Duplicate
            </Link>
            <Link href={newHrefFor(meta)} render={<Button size="sm" variant="secondary" icon={Plus} />}>
              New row
            </Link>
          </ButtonGroup>
          <Button size="sm" variant="destructive" className="shrink-0" onClick={handleDelete}>
            Delete
          </Button>
        </div>
      )}

      {!row ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Card className="sm:col-span-2 p-4">
            <div className="h-3.5 w-28 rounded animate-pulse mb-4" style={{ background: "var(--input)" }} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
              {[55, 40, 70, 35, 60, 45, 65, 50].map((w, i) => (
                <div key={i} className="flex flex-col gap-1.5">
                  <div className="h-2.5 rounded animate-pulse" style={{ background: "var(--border)", width: "38%" }} />
                  <div
                    className="h-3.5 rounded animate-pulse"
                    style={{
                      background: "var(--input)",
                      width: `${w}%`,
                    }}
                  />
                </div>
              ))}
            </div>
          </Card>
          {[68, 52].map((w, i) => (
            <Card key={i} className="p-4">
              <div className="h-3.5 rounded animate-pulse mb-3" style={{ background: "var(--input)", width: `${w}%` }} />
              <div className="flex flex-col gap-2">
                {[80, 60, 70].map((fw, fi) => (
                  <div key={fi} className="h-3 rounded animate-pulse" style={{ background: "var(--border)", width: `${fw}%` }} />
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <RelatedCard
              title="Details"
              expandKey="details"
              subtitle={[params.connection, schema, params.table].filter(Boolean).join(".")}
              menu={
                meta.writable
                  ? [
                      {
                        label: "Edit record",
                        icon: <Pencil className="size-3.5" />,
                        onClick: editHere,
                      },
                      {
                        label: "Duplicate",
                        icon: <Copy />,
                        onClick: duplicateHere,
                      },
                    ]
                  : []
              }
            >
              <FieldList
                meta={meta}
                row={row}
                fkLabels={data!.fkLabels}
                columnOverrides={resolveColumnOverrides(
                  schemaMeta.columnOverrides,
                  meta.connectionId,
                  meta.resolvedSchema,
                  meta.table.name,
                )}
              />
            </RelatedCard>
          </div>

          {htmlColumns.map((c) => (
            <div key={c.col.name} className="sm:col-span-2">
              <HtmlCard meta={meta} row={row} pk={pk} column={c.col.name} />
            </div>
          ))}

          {relations.belongsTo.map((b) => (
            <BelongsToCard key={b.column} title={b.title} target={b.target} value={row[b.column]} />
          ))}

          {pkValue != null &&
            relations.hasMany.map((h) => (
              <HasManyCard key={`${h.connection}.${h.schema}.${h.table}.${h.fkColumn}`} source={h} fkColumn={h.fkColumn} value={pkValue} />
            ))}

          {pkValue != null &&
            relations.manyToMany.map((m) => (
              <LinkedRecordsCard
                key={`${m.junctionSchema}.${m.junctionTable}.${m.selfFkColumn}.${m.otherFkColumn}`}
                title={humanize(m.otherTable)}
                target={m}
                selfValue={pkValue}
              />
            ))}

          {Object.keys(pk).length > 0 && (
            <div className="sm:col-span-2">
              <RecordComments connectionId={meta.connectionId} schema={meta.resolvedSchema} table={params.table} pk={pk} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function RecordPage() {
  return (
    <Suspense
      fallback={
        <div className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </div>
      }
    >
      <RecordView />
    </Suspense>
  );
}
