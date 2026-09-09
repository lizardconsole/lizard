"use client";

// Field controls to shape a BlockSpec against a known QueryResult. Rendered
// as a narrow, full-height rail (Grafana's panel-options sidebar) — grouped
// into labeled sections rather than one flat stack.
import { useId, useMemo } from "react";
import type { BlockSpec, ChartView, GalleryView, KanbanView, QueryResult, TableView, RecordView } from "@/lib/types";
import { CHART_TYPES } from "@/lib/types";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Chip } from "@/components/ui/chip";
import { Switch } from "@/components/ui/switch";
import { ColumnsSelect } from "@/components/browse/columns-select";
import { ChartTypeSelect } from "@/components/charts/chart-type-select";
import { DataSelect } from "@/components/ui/data-select";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { useConnection } from "@/components/connections/use-connections";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { supportsSchemas } from "@/lib/types";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { effectiveKey } from "@/lib/introspect/heuristics";

// Label sits outside its own bordered box — the same outside-label pattern
// as the modal's "Data source"/"Preview" blocks, rather than one shared card
// with internal section dividers.
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div
        className="text-[11px] font-semibold tracking-wide uppercase"
        style={{ color: "var(--muted-foreground-faint)" }}
      >
        {title}
      </div>
      <div className="panel p-3 space-y-2.5" style={{ background: "var(--background)" }}>
        {children}
      </div>
    </div>
  );
}

// What a block gets when switched to a chart — bar is the least
// assumption-laden default, and the field pickers open empty rather than
// guessing which columns were meant.
const DEFAULT_CHART_VIEW: ChartView = {
  kind: "chart",
  chartType: "bar",
  xField: null,
  yFields: [],
  seriesField: null,
  thresholds: null,
};

const DEFAULT_TABLE_VIEW: TableView = { kind: "table", columns: null };

// Kanban needs a column to group by, so it can only be offered once the
// result has one worth grouping on — see groupableColumns below.
function defaultKanbanView(groupBy: string): KanbanView {
  return { kind: "kanban", groupBy, titleField: null, keyField: null };
}

const DEFAULT_GALLERY_VIEW: GalleryView = { kind: "gallery", titleField: null, imageField: null, fields: [] };
const DEFAULT_RECORD_VIEW: RecordView = {
  kind: "record",
  titleField: null,
  subtitleField: null,
  imageField: null,
};

// Columns whose values make sensible kanban columns: low cardinality relative
// to the row count. There are no indexes or declared enums to consult — this
// is an arbitrary result set — so cardinality is measured from the rows that
// actually came back, which is also all the grouping will ever see.
const MAX_KANBAN_GROUPS = 12;

export function groupableColumns(result: QueryResult): string[] {
  return result.columns
    .map((c) => c.name)
    .filter((name) => {
      const distinct = new Set(result.rows.map((r) => String(r[name] ?? ""))).size;
      return distinct > 1 && distinct <= MAX_KANBAN_GROUPS && distinct < result.rows.length;
    });
}

export interface SpecControlsProps {
  spec: BlockSpec;
  result: QueryResult;
  onChange: (spec: BlockSpec) => void;
}

export function SpecControls({ spec, result, onChange }: SpecControlsProps) {
  const id = useId();
  const cols = result.columns.map((c) => c.name);
  const columnsByName = useMemo(() => new Map(result.columns.map((c) => [c.name, c])), [result.columns]);

  // Narrowed once here so the chart section below doesn't re-test the union
  // on every field it touches.
  const chart = spec.view.kind === "chart" ? spec.view : null;
  const setChart = (patch: Partial<ChartView>) => {
    if (!chart) return;
    onChange({ ...spec, view: { ...chart, ...patch } });
  };
  const kanban = spec.view.kind === "kanban" ? spec.view : null;
  const gallery = spec.view.kind === "gallery" ? spec.view : null;
  const record = spec.view.kind === "record" ? spec.view : null;

  // Kanban is only offered when some column actually groups — with no schema
  // to consult, that's decided from the returned rows.
  const groupable = useMemo(() => groupableColumns(result), [result]);

  // "Details link" (row click → record page) state, driven off spec.linkTo —
  // picking a connection seeds a linkTo object with the rest blank; clearing
  // the connection drops it back to null. Row clicks only wire up once
  // connection/table/keyField/keyColumn are all non-empty.
  const link = spec.linkTo;
  const linkConnection = link?.connection ?? "";
  // Resolved on its own rather than searched in the page above: a saved link
  // may point at a connection that sorts past it.
  const { connection: linkConn } = useConnection(linkConnection || undefined);
  const linkHasSchema = !!linkConn && supportsSchemas(linkConn.engine);
  const { schemas: linkSchemas } = useConnectionSchemas(linkHasSchema ? linkConnection : undefined);
  const linkSchema = link?.schema ?? "";
  const { schemaMeta: linkSchemaMeta } = useSchemaMeta(
    linkConnection || undefined,
    linkHasSchema ? linkSchema || undefined : undefined,
  );
  const linkTables = linkSchemaMeta?.tables ?? [];
  const linkTableInfo = linkTables.find((t) => t.name === link?.table);

  function setLink(patch: Partial<NonNullable<BlockSpec["linkTo"]>>) {
    const merged = {
      connection: link?.connection ?? "",
      schema: link?.schema ?? null,
      table: link?.table ?? "",
      keyField: link?.keyField ?? "",
      keyColumn: link?.keyColumn ?? "",
      ...patch,
    };
    onChange({ ...spec, linkTo: merged.connection ? merged : null });
  }

  return (
    <div className="space-y-4">
      <Section title="Panel">
        <div>
          <label className="label" htmlFor={`${id}-title`}>
            Title
          </label>
          <Input
            id={`${id}-title`}
            value={spec.title}
            onChange={(e) => onChange({ ...spec, title: e.target.value })}
          />
        </div>
        <div>
          <label className="label">View</label>
          {/* A table isn't a chart type, so it isn't in the chart picker —
              picking between the two kinds comes first, and the chart-specific
              controls only exist once "Chart" is the kind. */}
          <div className="flex gap-1.5 flex-wrap">
            <Chip
              active={spec.view.kind === "table"}
              onClick={() => spec.view.kind !== "table" && onChange({ ...spec, view: DEFAULT_TABLE_VIEW })}
            >
              Table
            </Chip>
            <Chip
              active={spec.view.kind === "chart"}
              onClick={() => spec.view.kind !== "chart" && onChange({ ...spec, view: DEFAULT_CHART_VIEW })}
            >
              Chart
            </Chip>
            {/* Only offered when the result has a column worth grouping on —
                otherwise picking it produces one column per row. */}
            {groupable.length > 0 && (
              <Chip
                active={spec.view.kind === "kanban"}
                onClick={() =>
                  spec.view.kind !== "kanban" && onChange({ ...spec, view: defaultKanbanView(groupable[0]) })
                }
              >
                Kanban
              </Chip>
            )}
            <Chip
              active={spec.view.kind === "gallery"}
              onClick={() => spec.view.kind !== "gallery" && onChange({ ...spec, view: DEFAULT_GALLERY_VIEW })}
            >
              Gallery
            </Chip>
            <Chip
              active={spec.view.kind === "record"}
              onClick={() => spec.view.kind !== "record" && onChange({ ...spec, view: DEFAULT_RECORD_VIEW })}
            >
              Details
            </Chip>
          </div>
        </div>
        {chart && (
          <div>
            <label className="label">Chart type</label>
            <ChartTypeSelect
              value={chart.chartType}
              onChange={(chartType) =>
                setChart({
                  chartType,
                  // Pie/donut/heatmap/gauge/stat only ever render yFields[0]
                  // (see chart-renderer.tsx) — carrying forward a multi-field
                  // selection from a line/bar chart left the extra fields
                  // still shown as "active" in the picker below with no
                  // indication the renderer was silently ignoring them.
                  yFields: CHART_TYPES[chartType].singleValueField ? chart.yFields.slice(0, 1) : chart.yFields,
                })
              }
            />
          </div>
        )}
      </Section>

      {chart && (
        <Section title="Fields">
          {CHART_TYPES[chart.chartType].needsXField && (
            <div>
              <label className="label">X field</label>
              <ColumnsSelect
                items={result.columns}
                value={(chart.xField ? columnsByName.get(chart.xField) : null) ?? null}
                onChange={(col) => setChart({ xField: col?.name ?? null })}
                placeholder="—"
                className="w-full"
              />
            </div>
          )}
          <div>
            <label className="label">
              {CHART_TYPES[chart.chartType].singleValueField ? "Value field" : "Y fields"}
            </label>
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
            (["line", "area", "area-stacked", "bar", "bar-stacked", "bar-horizontal"].includes(chart.chartType) &&
              chart.yFields.length === 1)) && (
            <div>
              <label className="label">
                {chart.chartType === "heatmap" ? "Y field (rows)" : "Split into series by (optional)"}
              </label>
              <ColumnsSelect
                items={result.columns.filter((c) => !chart.yFields.includes(c.name) && c.name !== chart.xField)}
                value={(chart.seriesField ? columnsByName.get(chart.seriesField) : null) ?? null}
                onChange={(col) => setChart({ seriesField: col?.name ?? null })}
                placeholder="—"
                className="w-full"
              />
            </div>
          )}
        </Section>
      )}

      {kanban && (
        <Section title="Fields">
          <div>
            <label className="label">Group by</label>
            <ColumnsSelect
              items={result.columns.filter((c) => groupable.includes(c.name))}
              value={columnsByName.get(kanban.groupBy) ?? null}
              onChange={(col) => col && onChange({ ...spec, view: { ...kanban, groupBy: col.name } })}
              placeholder="—"
              className="w-full"
            />
          </div>
          <div>
            <label className="label">Card title</label>
            <ColumnsSelect
              items={result.columns}
              value={(kanban.titleField ? columnsByName.get(kanban.titleField) : null) ?? null}
              onChange={(col) => onChange({ ...spec, view: { ...kanban, titleField: col?.name ?? null } })}
              placeholder="— first column —"
              className="w-full"
            />
          </div>
          <div>
            <label className="label">Row key</label>
            <ColumnsSelect
              items={result.columns}
              value={(kanban.keyField ? columnsByName.get(kanban.keyField) : null) ?? null}
              onChange={(col) => onChange({ ...spec, view: { ...kanban, keyField: col?.name ?? null } })}
              placeholder="— row position —"
              className="w-full"
            />
            <p className="text-[11px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
              Identifies a card. A query result has no primary key of its own, so pick the column that does — without
              one, cards are keyed by position, a click can&apos;t say which row it was, and dragging stays off.
            </p>
          </div>
        </Section>
      )}

      {gallery && (
        <Section title="Fields">
          <div>
            <label className="label">Card title</label>
            <ColumnsSelect
              items={result.columns}
              value={(gallery.titleField ? columnsByName.get(gallery.titleField) : null) ?? null}
              onChange={(col) => onChange({ ...spec, view: { ...gallery, titleField: col?.name ?? null } })}
              placeholder="— first column —"
              className="w-full"
            />
          </div>
          <div>
            <label className="label">Image URL column</label>
            <ColumnsSelect
              items={result.columns}
              value={(gallery.imageField ? columnsByName.get(gallery.imageField) : null) ?? null}
              onChange={(col) => onChange({ ...spec, view: { ...gallery, imageField: col?.name ?? null } })}
              placeholder="— none —"
              className="w-full"
            />
          </div>
          <div>
            <label className="label">Fields on each card</label>
            <div className="flex gap-1.5 flex-wrap max-h-32 overflow-y-auto scrollbar-thin p-0.5">
              {cols.map((c) => {
                const active = gallery.fields.includes(c);
                return (
                  <Badge
                    key={c}
                    variant={active ? "default" : "outline"}
                    className={active ? undefined : "bg-muted"}
                    render={
                      <button
                        onClick={() =>
                          onChange({
                            ...spec,
                            view: {
                              ...gallery,
                              fields: active ? gallery.fields.filter((f) => f !== c) : [...gallery.fields, c],
                            },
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
        </Section>
      )}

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
                    titleField: col?.name ?? null,
                    subtitleField: col ? record.subtitleField : null,
                    imageField: col ? record.imageField : null,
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
                  onChange={(col) => onChange({ ...spec, view: { ...record, subtitleField: col?.name ?? null } })}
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
                  onChange={(col) => onChange({ ...spec, view: { ...record, imageField: col?.name ?? null } })}
                  placeholder="— none —"
                  clearable
                  className="w-full"
                />
              </div>
            </>
          )}
        </Section>
      )}

      {/* Row-click navigation applies to any view that shows rows. */}
      {spec.view.kind !== "chart" && (
        <Section title="Details link">
          <div>
            <label className="label">Connection</label>
            <ConnectionPicker
              value={linkConn}
              onChange={(c) => setLink({ connection: c?.name ?? "", schema: null, table: "", keyColumn: "" })}
              placeholder="— none —"
              clearable
              className="w-full"
            />
          </div>
          {linkConnection && linkHasSchema && (
            <div>
              <label className="label">Schema</label>
              <DataSelect
                items={linkSchemas}
                value={linkSchemas.find((s) => s === linkSchema) ?? null}
                onChange={(s) => setLink({ schema: s ?? null, table: "", keyColumn: "" })}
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
                  setLink({ table: name, keyColumn: t ? (effectiveKey(t)[0] ?? t.columns[0]?.name ?? "") : "" });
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
                      warn: e.target.value === "" ? null : Number(e.target.value),
                      crit: chart!.thresholds?.crit ?? null,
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
                      crit: e.target.value === "" ? null : Number(e.target.value),
                      warn: chart!.thresholds?.warn ?? null,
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
                    warn: chart!.thresholds?.warn ?? null,
                    crit: chart!.thresholds?.crit ?? null,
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
            onChange={(e) => onChange({ ...spec, cacheSeconds: e.target.value === "" ? null : Number(e.target.value) })}
            placeholder="off"
          />
        </div>
      </Section>
    </div>
  );
}
