"use client";

import type { ChildrenProps } from "@/lib/types";
import { useId, useMemo, type ReactNode } from "react";
import { BarChart3, Braces, CodeXml, FileText, LayoutGrid, Sheet, SquareKanban, Table2, Workflow, type LucideIcon } from "lucide-react";
import type {
  BlockSpec,
  BlockView,
  ChartType,
  ChartView,
  DocumentView,
  FlowView,
  HTMLView,
  GalleryView,
  KanbanView,
  PivotView,
  QueryResult,
  TableView,
  RecordView,
  ViewHint,
} from "@/lib/types";
import { CHART_TYPES, FLOW_DIRECTIONS, PIVOT_AGGREGATES, type FlowDirection } from "@/lib/types";
import { cn } from "@/lib/utils";
import { classifyColumns } from "@/lib/charts/suggest";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ColumnsSelect } from "@/components/browse/columns-select";
import { ChartTypeSelect } from "@/components/charts/chart-type-select";
import { galleryCardFields, galleryTitleField } from "@/components/charts/result-card-views";
import { DataSelect } from "@/components/ui/data-select";
import { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty } from "@/components/ui/combobox";
import { useConnection } from "@/components/connections/hooks";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnectionSchemas } from "@/components/browse/hooks";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { effectiveKey } from "@/lib/introspect/heuristics";

interface SectionProps extends ChildrenProps {
  title: string;
}

function Section({ title, children }: SectionProps) {
  return (
    <div className="space-y-2">
      <div className="text-[11px] font-semibold tracking-wide uppercase text-muted-foreground-faint">{title}</div>
      <div className="panel p-3 space-y-2.5 bg-background">{children}</div>
    </div>
  );
}

const DEFAULT_CHART_VIEW: ChartView = {
  kind: "chart",
  chartType: "bar",
  yFields: [],
};

const DEFAULT_TABLE_VIEW: TableView = { kind: "table" };

function defaultKanbanView(groupBy: string): KanbanView {
  return { kind: "kanban", groupBy };
}

const DEFAULT_GALLERY_VIEW: GalleryView = { kind: "gallery", fields: [] };
const DEFAULT_RECORD_VIEW: RecordView = { kind: "record" };
const DEFAULT_DOCUMENT_VIEW: DocumentView = { kind: "document" };

const MAX_KANBAN_GROUPS = 12;

export function groupableColumns(result: QueryResult): string[] {
  return result.columns
    .map((c) => c.name)
    .filter((name) => {
      const distinct = new Set(result.rows.map((r) => String(r[name] ?? ""))).size;
      return distinct > 1 && distinct <= MAX_KANBAN_GROUPS && distinct < result.rows.length;
    });
}

export function defaultPivotView(result: QueryResult): PivotView | null {
  const roles = classifyColumns(result);
  const names = result.columns.map((c) => c.name);
  const rowField = names.find((n) => roles[n] === "categorical" || roles[n] === "temporal") ?? names[0];
  if (!rowField) return null;
  const valueField = names.find((n) => n !== rowField && roles[n] === "numeric");
  return { kind: "pivot", rowField, valueField, aggregate: valueField ? "sum" : "count" };
}

export function defaultFlowView(result: QueryResult): FlowView | null {
  const roles = classifyColumns(result);
  const names = result.columns.map((c) => c.name);
  const candidates = names.filter((n) => roles[n] !== "numeric");
  const [sourceField, targetField] = candidates.length >= 2 ? candidates : names;
  if (!sourceField || !targetField) return null;
  const view: FlowView = { kind: "flow", sourceField, targetField, direction: "LR" };
  const labelField = names.find((n) => roles[n] === "numeric");
  if (labelField) view.labelField = labelField;
  return view;
}

export function defaultHTMLView(result: QueryResult): HTMLView | null {
  const first = result.rows[0] ?? {};
  const looksLikeHTML = result.columns.find((c) => {
    const value = first[c.name];
    return typeof value === "string" && value.trimStart().startsWith("<");
  });
  const field = looksLikeHTML?.name ?? result.columns[0]?.name;
  return field ? { kind: "html", field } : null;
}

const VIEW_TILES: Record<Exclude<ViewHint, ChartType>, { label: string; icon: LucideIcon }> = {
  table: { label: "Table", icon: Table2 },
  kanban: { label: "Kanban", icon: SquareKanban },
  gallery: { label: "Gallery", icon: LayoutGrid },
  record: { label: "Details", icon: FileText },
  document: { label: "Document", icon: Braces },
  pivot: { label: "Pivot", icon: Sheet },
  flow: { label: "Flow", icon: Workflow },
  html: { label: "HTML", icon: CodeXml },
};

const TILE_ORDER = ["table", "chart", "pivot", "kanban", "gallery", "record", "document", "flow", "html"] as const;

function isChartType(hint: ViewHint): hint is ChartType {
  return hint in CHART_TYPES;
}

export function viewTypeLabel(hint: ViewHint): string {
  return isChartType(hint) ? CHART_TYPES[hint].label : VIEW_TILES[hint].label;
}

interface PanelViewSectionProps {
  value: ViewHint | undefined;
  onChange(hint: ViewHint | undefined): void;
  kanbanDisabled?: boolean;
  clearable?: boolean;
  footer?: ReactNode;
}

export function PanelViewSection({ value, onChange, kanbanDisabled = false, clearable = false, footer }: PanelViewSectionProps) {
  const chartType = value && isChartType(value) ? value : null;

  function pick(tile: (typeof TILE_ORDER)[number]) {
    const active = tile === "chart" ? chartType !== null : value === tile;
    if (active) {
      if (clearable) onChange(undefined);
      return;
    }
    onChange(tile === "chart" ? DEFAULT_CHART_VIEW.chartType : tile);
  }

  return (
    <Section title="Panel">
      <div>
        <label className="label">View</label>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-1.5">
          {TILE_ORDER.map((tile) => {
            const { label, icon: Icon } = tile === "chart" ? { label: "Chart", icon: BarChart3 } : VIEW_TILES[tile];
            const active = tile === "chart" ? chartType !== null : value === tile;
            const disabled = tile === "kanban" && kanbanDisabled;
            return (
              <button
                key={tile}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                title={disabled ? "No column with a few repeating values to group by" : label}
                onClick={() => pick(tile)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-md border bg-card px-1 py-2 text-[11px] text-muted-foreground transition-colors",
                  "hover:border-foreground/20 hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
                  active && "border-primary/40 bg-primary/10 text-primary hover:border-primary/40 hover:text-primary",
                )}
              >
                <Icon className="size-4" />
                {label}
              </button>
            );
          })}
        </div>
      </div>
      {chartType && (
        <div>
          <label className="label">Chart type</label>
          <ChartTypeSelect value={chartType} onChange={onChange} />
        </div>
      )}
      {footer}
    </Section>
  );
}

function withSankeyFields(view: ChartView, result: QueryResult): ChartView {
  const roles = classifyColumns(result);
  const labels = result.columns.map((c) => c.name).filter((n) => roles[n] !== "numeric" && !view.yFields.includes(n));
  const xField = view.xField && labels.includes(view.xField) ? view.xField : labels[0];
  const seriesField =
    view.seriesField && view.seriesField !== xField && labels.includes(view.seriesField)
      ? view.seriesField
      : labels.find((n) => n !== xField);
  return { ...view, xField, seriesField };
}

function valueFieldsLabel(chartType: ChartType): string {
  if (chartType === "combo") return "Y fields (first = bars, rest = lines)";
  if (chartType === "sankey") return "Value field (optional, counts rows if empty)";
  if (CHART_TYPES[chartType].singleValueField) return "Value field";
  return "Y fields";
}

function seriesFieldLabel(chartType: ChartType): string {
  if (chartType === "heatmap") return "Y field (rows)";
  if (chartType === "treemap") return "Group into parents by (optional)";
  if (chartType === "sankey") return "Target";
  return "Split into series by (optional)";
}

const FLOW_DIRECTION_LABELS: Record<FlowDirection, string> = {
  LR: "Left to right",
  TB: "Top to bottom",
};

export interface FlowFieldsProps {
  view: FlowView;
  result: QueryResult;
  onChange(view: FlowView): void;
}

export function FlowFields({ view, result, onChange }: FlowFieldsProps) {
  const columnsByName = useMemo(() => new Map(result.columns.map((c) => [c.name, c])), [result.columns]);
  return (
    <Section title="Fields">
      <div>
        <label className="label">Source</label>
        <ColumnsSelect
          items={result.columns.filter((c) => c.name !== view.targetField)}
          value={columnsByName.get(view.sourceField) ?? null}
          onChange={(col) => col && onChange({ ...view, sourceField: col.name })}
          placeholder="—"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Target</label>
        <ColumnsSelect
          items={result.columns.filter((c) => c.name !== view.sourceField)}
          value={columnsByName.get(view.targetField) ?? null}
          onChange={(col) => col && onChange({ ...view, targetField: col.name })}
          placeholder="—"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Edge label</label>
        <ColumnsSelect
          items={result.columns}
          value={(view.labelField ? columnsByName.get(view.labelField) : null) ?? null}
          onChange={(col) => onChange({ ...view, labelField: col?.name ?? undefined })}
          placeholder="— none —"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Direction</label>
        <DataSelect
          items={[...FLOW_DIRECTIONS]}
          value={view.direction}
          onChange={(direction) => direction && onChange({ ...view, direction })}
          getValue={(d) => d}
          getLabel={(d) => FLOW_DIRECTION_LABELS[d]}
          className="w-full"
        />
      </div>
    </Section>
  );
}

export interface HTMLFieldsProps {
  view: HTMLView;
  result: QueryResult;
  onChange(view: HTMLView): void;
}

export function HTMLFields({ view, result, onChange }: HTMLFieldsProps) {
  return (
    <Section title="Fields">
      <div>
        <label className="label">HTML column</label>
        <ColumnsSelect
          items={result.columns}
          value={result.columns.find((c) => c.name === view.field) ?? null}
          onChange={(col) => col && onChange({ ...view, field: col.name })}
          placeholder="—"
          className="w-full"
        />
      </div>
    </Section>
  );
}

export interface KanbanFieldsProps {
  view: KanbanView;
  result: QueryResult;
  groupable: string[];
  onChange(view: KanbanView): void;
}

export function KanbanFields({ view, result, groupable, onChange }: KanbanFieldsProps) {
  const columnsByName = useMemo(() => new Map(result.columns.map((c) => [c.name, c])), [result.columns]);
  return (
    <Section title="Fields">
      <div>
        <label className="label">Group by</label>
        <ColumnsSelect
          items={result.columns.filter((c) => groupable.includes(c.name))}
          value={columnsByName.get(view.groupBy) ?? null}
          onChange={(col) => col && onChange({ ...view, groupBy: col.name })}
          placeholder="—"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Card title</label>
        <ColumnsSelect
          items={result.columns}
          value={(view.titleField ? columnsByName.get(view.titleField) : null) ?? null}
          onChange={(col) => onChange({ ...view, titleField: col?.name ?? undefined })}
          placeholder="— first column —"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Row key</label>
        <ColumnsSelect
          items={result.columns}
          value={(view.keyField ? columnsByName.get(view.keyField) : null) ?? null}
          onChange={(col) => onChange({ ...view, keyField: col?.name ?? undefined })}
          placeholder="— row position —"
          className="w-full"
        />
        <p className="text-[11px] mt-1 text-muted-foreground-faint">
          Identifies a card. A query result has no primary key of its own, so pick the column that does — without one, cards are keyed by
          position, a click can&apos;t say which row it was, and dragging stays off.
        </p>
      </div>
    </Section>
  );
}

export interface GalleryFieldsProps {
  view: GalleryView;
  result: QueryResult;
  onChange(view: GalleryView): void;
}

export function GalleryFields({ view, result, onChange }: GalleryFieldsProps) {
  const cols = result.columns.map((c) => c.name);
  const columnsByName = useMemo(() => new Map(result.columns.map((c) => [c.name, c])), [result.columns]);
  const title = galleryTitleField(cols, view.titleField);
  const fields = galleryCardFields(cols, view);
  return (
    <Section title="Fields">
      <div>
        <label className="label">Card title</label>
        <ColumnsSelect
          items={result.columns}
          value={columnsByName.get(title) ?? null}
          onChange={(col) => onChange({ ...view, titleField: col?.name ?? undefined })}
          placeholder="— first column —"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Image URL column</label>
        <ColumnsSelect
          items={result.columns}
          value={(view.imageField ? columnsByName.get(view.imageField) : null) ?? null}
          onChange={(col) => onChange({ ...view, imageField: col?.name ?? undefined })}
          placeholder="— none —"
          className="w-full"
        />
      </div>
      <div>
        <label className="label">Fields on each card</label>
        <div className="flex gap-1.5 flex-wrap max-h-32 overflow-y-auto scrollbar-thin p-0.5">
          {cols.map((c) => {
            const active = fields.includes(c);
            return (
              <Badge
                key={c}
                variant={active ? "default" : "outline"}
                className={active ? undefined : "bg-muted"}
                render={<button onClick={() => onChange({ ...view, fields: active ? fields.filter((f) => f !== c) : [...fields, c] })} />}
              >
                {c}
              </Badge>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

export interface SpecControlsProps {
  spec: BlockSpec;
  result: QueryResult;
  onChange(spec: BlockSpec): void;
}

export function SpecControls({ spec, result, onChange }: SpecControlsProps) {
  const id = useId();
  const cols = result.columns.map((c) => c.name);
  const columnsByName = useMemo(() => new Map(result.columns.map((c) => [c.name, c])), [result.columns]);

  const chart = spec.view.kind === "chart" ? spec.view : null;
  const setChart = (patch: Partial<ChartView>) => {
    if (!chart) return;
    onChange({ ...spec, view: { ...chart, ...patch } });
  };
  const kanban = spec.view.kind === "kanban" ? spec.view : null;
  const gallery = spec.view.kind === "gallery" ? spec.view : null;
  const record = spec.view.kind === "record" ? spec.view : null;
  const pivot = spec.view.kind === "pivot" ? spec.view : null;
  const flow = spec.view.kind === "flow" ? spec.view : null;
  const html = spec.view.kind === "html" ? spec.view : null;
  const setPivot = (patch: Partial<PivotView>) => {
    if (pivot) onChange({ ...spec, view: { ...pivot, ...patch } });
  };

  const groupable = useMemo(() => groupableColumns(result), [result]);

  function viewFromHint(hint: ViewHint): BlockView {
    if (hint === "table") return DEFAULT_TABLE_VIEW;
    if (hint === "gallery") return DEFAULT_GALLERY_VIEW;
    if (hint === "record") return DEFAULT_RECORD_VIEW;
    if (hint === "document") return DEFAULT_DOCUMENT_VIEW;
    if (hint === "kanban") return groupable[0] ? defaultKanbanView(groupable[0]) : spec.view;
    if (hint === "pivot") return defaultPivotView(result) ?? spec.view;
    if (hint === "flow") return defaultFlowView(result) ?? spec.view;
    if (hint === "html") return defaultHTMLView(result) ?? spec.view;
    if (!chart) return { ...DEFAULT_CHART_VIEW, chartType: hint };
    const next: ChartView = {
      ...chart,
      chartType: hint,
      yFields: CHART_TYPES[hint].singleValueField ? chart.yFields.slice(0, 1) : chart.yFields,
    };
    return hint === "sankey" ? withSankeyFields(next, result) : next;
  }

  const link = spec.linkTo;
  const linkConnection = link?.connection ?? "";
  const { connection: linkConn } = useConnection(linkConnection || undefined);
  const {
    schemas: linkSchemas,
    hasSchemas: linkHasSchema,
    showSchemaPicker: linkShowsSchemas,
  } = useConnectionSchemas(linkConnection || undefined);
  const linkSchema = linkHasSchema && !linkShowsSchemas ? linkSchemas[0]! : (link?.schema ?? "");
  const { schemaMeta: linkSchemaMeta } = useSchemaMeta(linkConnection || undefined, linkHasSchema ? linkSchema || undefined : undefined);
  const linkTables = linkSchemaMeta?.tables ?? [];
  const linkTableInfo = linkTables.find((t) => t.name === link?.table);

  function setLink(patch: Partial<NonNullable<BlockSpec["linkTo"]>>) {
    const merged = {
      connection: link?.connection ?? "",
      schema: link?.schema ?? undefined,
      table: link?.table ?? "",
      keyField: link?.keyField ?? "",
      keyColumn: link?.keyColumn ?? "",
      ...patch,
    };
    onChange({ ...spec, linkTo: merged.connection ? merged : undefined });
  }

  return (
    <div className="space-y-4">
      <PanelViewSection
        value={spec.view.kind === "chart" ? spec.view.chartType : spec.view.kind}
        kanbanDisabled={groupable.length === 0}
        onChange={(hint) => hint && onChange({ ...spec, view: viewFromHint(hint) })}
      />

      {chart && (
        <Section title="Fields">
          {CHART_TYPES[chart.chartType].needsXField && (
            <div>
              <label className="label">{chart.chartType === "sankey" ? "Source" : "X field"}</label>
              <ColumnsSelect
                items={result.columns}
                value={(chart.xField ? columnsByName.get(chart.xField) : null) ?? null}
                onChange={(col) => setChart({ xField: col?.name })}
                placeholder="—"
                className="w-full"
              />
            </div>
          )}
          <div>
            <label className="label">{valueFieldsLabel(chart.chartType)}</label>
            <div className="flex gap-1.5 flex-wrap max-h-32 overflow-y-auto scrollbar-thin p-0.5">
              {cols.map((c) => {
                const active = chart.yFields.includes(c);
                const singleValue = CHART_TYPES[chart.chartType].singleValueField;
                return (
                  <Badge
                    key={c}
                    variant={active ? "default" : "outline"}
                    className={active ? undefined : "bg-muted"}
                    render={
                      <button
                        onClick={() =>
                          setChart({
                            yFields: singleValue
                              ? active
                                ? []
                                : [c]
                              : active
                                ? chart.yFields.filter((y) => y !== c)
                                : [...chart.yFields, c].slice(0, 6),
                          })
                        }
                      />
                    }
                  >
                    {c}
                  </Badge>
                );
              })}
            </div>
          </div>
          {(chart.chartType === "heatmap" ||
            chart.chartType === "treemap" ||
            chart.chartType === "sankey" ||
            (["line", "area", "area-stacked", "bar", "bar-stacked", "bar-horizontal"].includes(chart.chartType) &&
              chart.yFields.length === 1)) && (
            <div>
              <label className="label">{seriesFieldLabel(chart.chartType)}</label>
              <ColumnsSelect
                items={result.columns.filter((c) => !chart.yFields.includes(c.name) && c.name !== chart.xField)}
                value={(chart.seriesField ? columnsByName.get(chart.seriesField) : null) ?? null}
                onChange={(col) => setChart({ seriesField: col?.name })}
                placeholder="—"
                className="w-full"
              />
            </div>
          )}
        </Section>
      )}

      {pivot && (
        <Section title="Fields">
          <div>
            <label className="label">Rows</label>
            <ColumnsSelect
              items={result.columns}
              value={columnsByName.get(pivot.rowField) ?? null}
              onChange={(col) => col && setPivot({ rowField: col.name })}
              placeholder="—"
              className="w-full"
            />
          </div>
          <div>
            <label className="label">Columns</label>
            <ColumnsSelect
              items={result.columns.filter((c) => c.name !== pivot.rowField)}
              value={(pivot.columnField ? columnsByName.get(pivot.columnField) : null) ?? null}
              onChange={(col) => setPivot({ columnField: col?.name ?? undefined })}
              placeholder="— one total column —"
              className="w-full"
            />
          </div>
          <div>
            <label className="label">Value</label>
            <ColumnsSelect
              items={result.columns.filter((c) => c.name !== pivot.rowField && c.name !== pivot.columnField)}
              value={(pivot.valueField ? columnsByName.get(pivot.valueField) : null) ?? null}
              onChange={(col) => setPivot({ valueField: col?.name ?? undefined, aggregate: col ? pivot.aggregate : "count" })}
              placeholder="— count rows —"
              className="w-full"
            />
          </div>
          {pivot.valueField && (
            <div>
              <label className="label">Summarize by</label>
              <div className="flex gap-1.5 flex-wrap">
                {PIVOT_AGGREGATES.map((aggregate) => (
                  <Badge
                    key={aggregate}
                    variant={pivot.aggregate === aggregate ? "default" : "outline"}
                    className={pivot.aggregate === aggregate ? undefined : "bg-muted"}
                    render={<button onClick={() => setPivot({ aggregate })}>{aggregate}</button>}
                  />
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {kanban && <KanbanFields view={kanban} result={result} groupable={groupable} onChange={(view) => onChange({ ...spec, view })} />}

      {gallery && <GalleryFields view={gallery} result={result} onChange={(view) => onChange({ ...spec, view })} />}

      {flow && <FlowFields view={flow} result={result} onChange={(view) => onChange({ ...spec, view })} />}
      {html && <HTMLFields view={html} result={result} onChange={(view) => onChange({ ...spec, view })} />}

      {record && (
        <Section title="Fields">
          <div>
            <label className="label">Title field</label>
            <ColumnsSelect
              items={result.columns}
              value={(record.titleField ? columnsByName.get(record.titleField) : null) ?? null}
              onChange={(col) =>
                onChange({
                  ...spec,
                  view: {
                    ...record,
                    titleField: col?.name ?? undefined,
                    subtitleField: col ? record.subtitleField : undefined,
                    imageField: col ? record.imageField : undefined,
                  },
                })
              }
              placeholder="— select column —"
              clearable
              className="w-full"
            />
          </div>
          {record.titleField && (
            <>
              <div>
                <label className="label">Subtitle field</label>
                <ColumnsSelect
                  items={result.columns.filter((c) => c.name !== record.titleField)}
                  value={(record.subtitleField ? columnsByName.get(record.subtitleField) : null) ?? null}
                  onChange={(col) => onChange({ ...spec, view: { ...record, subtitleField: col?.name ?? undefined } })}
                  placeholder="— none —"
                  clearable
                  className="w-full"
                />
              </div>
              <div>
                <label className="label">Image URL column</label>
                <ColumnsSelect
                  items={result.columns.filter((c) => c.name !== record.titleField && c.name !== record.subtitleField)}
                  value={(record.imageField ? columnsByName.get(record.imageField) : null) ?? null}
                  onChange={(col) => onChange({ ...spec, view: { ...record, imageField: col?.name ?? undefined } })}
                  placeholder="— none —"
                  clearable
                  className="w-full"
                />
              </div>
            </>
          )}
        </Section>
      )}

      {spec.view.kind !== "chart" && (
        <Section title="Details link">
          <div>
            <label className="label">Connection</label>
            <ConnectionPicker
              value={linkConn}
              onChange={(c) => setLink({ connection: c?.name ?? "", schema: undefined, table: "", keyColumn: "" })}
              placeholder="— none —"
              clearable
              className="w-full"
            />
          </div>
          {linkConnection && linkShowsSchemas && (
            <div>
              <label className="label">Schema</label>
              <DataSelect
                items={linkSchemas}
                value={linkSchemas.find((s) => s === linkSchema) ?? null}
                onChange={(s) => setLink({ schema: s ?? undefined, table: "", keyColumn: "" })}
                getValue={(s) => s}
                getLabel={(s) => s}
                placeholder="— select —"
                className="w-full"
              />
            </div>
          )}
          {linkConnection && (
            <div>
              <label className="label" htmlFor={`${id}-link-table`}>
                Table
              </label>
              <Combobox
                items={linkTables.map((t) => t.name)}
                value={link?.table ?? ""}
                onValueChange={(name) => {
                  if (!name) return;
                  const t = linkTables.find((x) => x.name === name);
                  setLink({
                    schema: linkSchema || undefined,
                    table: name,
                    keyColumn: t ? (effectiveKey(t)[0] ?? t.columns[0]?.name ?? "") : "",
                  });
                }}
              >
                <ComboboxInput id={`${id}-link-table`} placeholder="— select table —" className="w-full" />
                <ComboboxContent>
                  <ComboboxEmpty>No tables found</ComboboxEmpty>
                  <ComboboxList>
                    {(t) => (
                      <ComboboxItem key={t} value={t}>
                        {t}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
            </div>
          )}
          {linkConnection && link?.table && (
            <>
              <div>
                <label className="label">Key field (this query's column)</label>
                <ColumnsSelect
                  items={result.columns}
                  value={(link.keyField ? columnsByName.get(link.keyField) : null) ?? null}
                  onChange={(col) => setLink({ keyField: col?.name ?? "" })}
                  placeholder="— select column —"
                  className="w-full"
                />
              </div>
              <div>
                <label className="label">Matches target column</label>
                <ColumnsSelect
                  items={linkTableInfo?.columns ?? []}
                  value={linkTableInfo?.columns.find((c) => c.name === link.keyColumn) ?? null}
                  onChange={(col) => setLink({ keyColumn: col?.name ?? "" })}
                  placeholder="— select column —"
                  className="w-full"
                />
              </div>
            </>
          )}
        </Section>
      )}

      {chart && (chart.chartType === "stat" || chart.chartType === "gauge") && (
        <Section title="Thresholds">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor={`${id}-warn`}>
                Warn at
              </label>
              <Input
                id={`${id}-warn`}
                type="number"
                value={chart!.thresholds?.warn ?? ""}
                onChange={(e) =>
                  setChart({
                    thresholds: {
                      warn: e.target.value === "" ? undefined : Number(e.target.value),
                      crit: chart!.thresholds?.crit ?? undefined,
                      highIsBad: chart!.thresholds?.highIsBad ?? true,
                    },
                  })
                }
                placeholder="—"
              />
            </div>
            <div>
              <label className="label" htmlFor={`${id}-crit`}>
                Crit at
              </label>
              <Input
                id={`${id}-crit`}
                type="number"
                value={chart!.thresholds?.crit ?? ""}
                onChange={(e) =>
                  setChart({
                    thresholds: {
                      crit: e.target.value === "" ? undefined : Number(e.target.value),
                      warn: chart!.thresholds?.warn ?? undefined,
                      highIsBad: chart!.thresholds?.highIsBad ?? true,
                    },
                  })
                }
                placeholder="—"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer">
            <Switch
              size="sm"
              checked={chart!.thresholds?.highIsBad ?? true}
              onCheckedChange={(checked) =>
                setChart({
                  thresholds: {
                    warn: chart!.thresholds?.warn ?? undefined,
                    crit: chart!.thresholds?.crit ?? undefined,
                    highIsBad: checked,
                  },
                })
              }
            />
            Higher is bad
          </label>
        </Section>
      )}

      <Section title="Caching">
        <div>
          <label className="label" htmlFor={`${id}-cache-seconds`}>
            Server cache (seconds)
          </label>
          <Input
            id={`${id}-cache-seconds`}
            type="number"
            min={0}
            max={3600}
            value={spec.cacheSeconds ?? ""}
            onChange={(e) => onChange({ ...spec, cacheSeconds: e.target.value === "" ? undefined : Number(e.target.value) })}
            placeholder="off"
          />
        </div>
      </Section>
    </div>
  );
}
