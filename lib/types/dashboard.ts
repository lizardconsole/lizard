import type { QueryDialect, QueryResult, QueryTarget } from "./query";
import type { TimeRange } from "@/lib/date";
import type { QuerySourceFields } from "@/lib/schemas/dashboard";

export const CHART_TYPES = {
  line: { label: "Line", needsXField: true, singleValueField: false, aiHint: true },
  area: { label: "Area", needsXField: true, singleValueField: false, aiHint: true },
  "area-stacked": { label: "Area (stacked)", needsXField: true, singleValueField: false, aiHint: false },
  bar: { label: "Bar", needsXField: true, singleValueField: false, aiHint: true },
  "bar-stacked": { label: "Bar (stacked)", needsXField: true, singleValueField: false, aiHint: false },
  "bar-horizontal": { label: "Bar (horizontal)", needsXField: true, singleValueField: false, aiHint: false },
  scatter: { label: "Scatter", needsXField: true, singleValueField: false, aiHint: false },
  pie: { label: "Pie", needsXField: true, singleValueField: true, aiHint: true },
  donut: { label: "Donut", needsXField: true, singleValueField: true, aiHint: false },
  heatmap: { label: "Heatmap", needsXField: true, singleValueField: true, aiHint: false },
  gauge: { label: "Gauge", needsXField: false, singleValueField: true, aiHint: false },
  stat: { label: "Stat", needsXField: false, singleValueField: true, aiHint: true },
  combo: { label: "Combo (bar + line)", needsXField: true, singleValueField: false, aiHint: false },
  funnel: { label: "Funnel", needsXField: true, singleValueField: true, aiHint: false },
  treemap: { label: "Treemap", needsXField: true, singleValueField: true, aiHint: false },
  sankey: { label: "Sankey", needsXField: true, singleValueField: true, aiHint: false },
} as const satisfies Record<string, { label: string; needsXField: boolean; singleValueField: boolean; aiHint: boolean }>;

export type ChartType = keyof typeof CHART_TYPES;

export type AiHintableChartType = {
  [K in ChartType]: (typeof CHART_TYPES)[K]["aiHint"] extends true ? K : never;
}[ChartType];

export interface ChartLinkTarget {
  connection: string;
  schema?: string | undefined;
  table: string;
  keyField: string;
  keyColumn: string;
}

export interface ChartThresholds {
  warn?: number | undefined;
  crit?: number | undefined;
  highIsBad: boolean;
}

export interface QuerySpec {
  target: QueryTarget;
  sql: string;
  dialect: QueryDialect;
}

export interface ChartView {
  kind: "chart";
  chartType: ChartType;
  xField?: string | undefined;
  yFields: string[];
  seriesField?: string | undefined;
  thresholds?: ChartThresholds | undefined;
}

export interface TableView {
  kind: "table";
  columns?: string[] | undefined;
}

export interface KanbanView {
  kind: "kanban";
  groupBy: string;
  titleField?: string | undefined;
  keyField?: string | undefined;
}

export interface GalleryView {
  kind: "gallery";
  titleField?: string | undefined;
  imageField?: string | undefined;
  fields: string[];
}

export interface RecordView {
  kind: "record";
  titleField?: string | undefined;
  subtitleField?: string | undefined;
  imageField?: string | undefined;
}

export const PIVOT_AGGREGATES = ["sum", "count", "avg", "min", "max"] as const;

export type PivotAggregate = (typeof PIVOT_AGGREGATES)[number];

export interface PivotView {
  kind: "pivot";
  rowField: string;
  columnField?: string | undefined;
  valueField?: string | undefined;
  aggregate: PivotAggregate;
}

export interface DocumentView {
  kind: "document";
}

export const FLOW_DIRECTIONS = ["LR", "TB"] as const;

export type FlowDirection = (typeof FLOW_DIRECTIONS)[number];

export interface FlowView {
  kind: "flow";
  sourceField: string;
  targetField: string;
  labelField?: string | undefined;
  direction: FlowDirection;
}

export interface HTMLView {
  kind: "html";
  field: string;
}

export type BlockView = ChartView | TableView | KanbanView | GalleryView | RecordView | DocumentView | PivotView | FlowView | HTMLView;

export function blockViewKey(view: BlockView): string {
  return view.kind === "chart" ? view.chartType : view.kind;
}

const VIEW_KIND_LABELS: Record<Exclude<BlockView["kind"], "chart">, string> = {
  table: "Table",
  kanban: "Kanban",
  gallery: "Gallery",
  record: "Details",
  document: "Document",
  pivot: "Pivot",
  flow: "Flow",
  html: "HTML",
};

export function blockViewLabel(view: BlockView): string {
  return view.kind === "chart" ? CHART_TYPES[view.chartType].label : VIEW_KIND_LABELS[view.kind];
}

export interface BlockSpec {
  query: QuerySpec;
  view: BlockView;
  linkTo?: ChartLinkTarget | undefined;
  cacheSeconds?: number | undefined;
}

export interface PanelPosition {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PanelDraft {
  title: string;
  connections: string[];
  spec: BlockSpec;
}

export interface PanelWithSpec extends PanelDraft, PanelPosition {}

export interface Panel extends PanelWithSpec {
  id: string;
  dashboardId: string;
}

export interface PanelLayoutItem extends PanelPosition {
  id: string;
}

export interface DashboardRow {
  id: string;
  title: string;
  y: number;
}

export interface VariableOption {
  label: string;
  value: string;
  description?: string;
}

export type SelectSource = { kind: "static"; options: VariableOption[] } | ({ kind: "query" } & QuerySourceFields);

interface VariableBase {
  name: string;
  label: string;
}

export interface DateVariable extends VariableBase {
  type: "date" | "datetime";
  value: string;
}

export interface DateRangeVariable extends VariableBase {
  type: "daterange" | "datetimerange";
  from: string;
  to: string;
}

export type DashboardVariable =
  | (VariableBase & { type: "text"; value: string })
  | (VariableBase & { type: "number"; value: string })
  | (VariableBase & { type: "select"; source: SelectSource; value: string })
  | (VariableBase & { type: "multiselect"; source: SelectSource; values: string[] })
  | DateVariable
  | DateRangeVariable
  | (VariableBase &
      QuerySourceFields & {
        type: "autocomplete";
        value: string;
        limit?: number;
        descriptionField?: string | undefined;
      });

export interface DashboardOptions {
  showDatetime?: boolean;

  datetimeDefault?: TimeRange | null;

  rows?: DashboardRow[];
}

export interface Dashboard {
  id: string;
  name: string;
  refreshSeconds: number | null;
  createdAt: string;
  panels: Panel[];
  variables: DashboardVariable[];
  ownerId: string;
  options: DashboardOptions;
  shared: boolean;
  teams: string[];
  tags: string[];
}

export type DashboardPermission = "edit" | "manage";

export interface DashboardOwner {
  id: string;
  name: string | null;
  email: string;
}

export interface DashboardUserState {
  owner: DashboardOwner | null;
  permissions: DashboardPermission[];
  pinned: boolean;
}

export type PanelSpecView = Pick<BlockSpec, "view" | "linkTo">;

export interface PanelView extends PanelLayoutItem {
  title: string;
  spec: PanelSpecView;
  dependsOn: string[];
  revision: string;
}

export interface PanelResult extends QueryResult {
  connections: string[];
}

interface OptionListView extends VariableBase {
  options?: VariableOption[];
  dependsOn: string[];
}

export type VariableView =
  | Exclude<DashboardVariable, { type: "select" | "multiselect" | "autocomplete" }>
  | (OptionListView & { type: "select"; value: string })
  | (OptionListView & { type: "multiselect"; values: string[] })
  | (VariableBase & { type: "autocomplete"; value: string; dependsOn: string[] });

export type VariableState = DashboardVariable | VariableView;

export interface DashboardView extends Omit<Dashboard, "panels" | "variables" | "ownerId">, DashboardUserState {
  panels: PanelView[];
  variables: VariableView[];
  lockedPanelIds: string[];
}

export interface DashboardDefinition {
  panels: Panel[];
  variables: DashboardVariable[];
  options: DashboardOptions;
  versionId: number | null;
}

export type WithPermissionSet<T extends DashboardUserState> = Omit<T, "permissions"> & { permissions: ReadonlySet<DashboardPermission> };

export interface FetchedPanel extends Omit<PanelView, "dependsOn"> {
  dependsOn: ReadonlySet<string>;
}

export interface FetchedDashboard extends Omit<WithPermissionSet<DashboardView>, "panels"> {
  panels: FetchedPanel[];
}

export type EditableDashboard = Omit<WithPermissionSet<DashboardView>, "panels" | "variables"> & DashboardDefinition;

export type DashboardVisibility = "private" | "team" | "public";

export function dashboardVisibility(dashboard: Pick<Dashboard, "shared" | "teams">): DashboardVisibility {
  if (dashboard.shared) return "public";
  return dashboard.teams.length > 0 ? "team" : "private";
}

export interface DashboardSummary extends Omit<Dashboard, "panels" | "variables" | "ownerId">, DashboardUserState {
  panelCount: number;
}

export const DASHBOARD_AUDIENCE_PUBLIC = "public";

export const DASHBOARD_AUDIENCE_PRIVATE = "private";

export const DASHBOARD_SORTS = ["newest", "oldest", "name", "name_desc"] as const;

export type DashboardSort = (typeof DASHBOARD_SORTS)[number];

export const DEFAULT_DASHBOARD_SORT: DashboardSort = "newest";

export interface DashboardListFilter {
  owner?: string;
  audience?: string;
  connection?: string;
}

export interface DashboardTeamOption {
  id: string;
  label: string;
}

export interface RefreshSecondsPatch {
  refreshSeconds?: number | null;
}

export interface DashboardNamePatch extends RefreshSecondsPatch {
  name?: string;
}
