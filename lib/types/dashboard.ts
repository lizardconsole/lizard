import type { QueryTarget, SqlDialect } from "./query";

// Single source of truth for the chart-type list — spec-controls.tsx's type
// picker, the panels API's zod enum, and ChartType itself all derive from
// this instead of repeating the list independently. chart-renderer.tsx's
// per-type ECharts option-building deliberately does NOT derive from this:
// each type's option shape differs too much (pie's single x/y extraction,
// stat/table needing no ECharts option at all) for a shared descriptor to
// remove any of those branches.
//
// aiHint marks the forms suggestCharts() (lib/charts/suggest.ts) can
// actually produce from a result shape — what the AI planner is allowed to
// name in chartTypeHints/chartType (lib/types/ai.ts's CHART_TYPE_HINTS).
// Flagged here, not listed again there, so a new stacked/scatter/etc.
// variant can't silently start being offered to the model just by existing
// in this record.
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
} as const satisfies Record<
  string,
  { label: string; needsXField: boolean; singleValueField: boolean; aiHint: boolean }
>;

export type ChartType = keyof typeof CHART_TYPES;

// Extracts exactly the ChartType keys flagged aiHint: true, as a literal
// union — not a hand-listed one, so it can't drift from CHART_TYPES above.
export type AiHintableChartType = {
  [K in ChartType]: (typeof CHART_TYPES)[K]["aiHint"] extends true ? K : never;
}[ChartType];

// Row/point click on this panel navigates to the target table's record page
// (component/browse's recordHref) instead of doing nothing. keyField is the
// query result column holding the id value; keyColumn is the target table's
// column to match it against (usually its effective primary key).
export interface ChartLinkTarget {
  connection: string;
  schema?: string | null;
  table: string;
  keyField: string;
  keyColumn: string;
}

// Stat/gauge value coloring. highIsBad flips which threshold direction reads
// as "bad" (e.g. error rate vs. uptime %).
export interface ChartThresholds {
  warn: number | null;
  crit: number | null;
  highIsBad: boolean;
}

/** What a block runs. Exactly the fields runGuardedQuery executes on. */
export interface QuerySpec {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
}

/**
 * How a block renders its result.
 *
 * A discriminated union rather than one flat object with a nullable field per
 * view type: chart config (axes, series, thresholds) means nothing to a table,
 * and the kanban/gallery views still to come need their own config again.
 * Flattening them all together would make every field optional and leave
 * nothing able to state which combinations are actually valid.
 *
 * `table` is deliberately NOT a ChartType. It was one, and every consumer had
 * to special-case it — chart-renderer bailed out before building an ECharts
 * option, spec-controls hid the axis pickers, suggest.ts emitted it as a
 * pseudo-suggestion. It renders rows, not a chart; the union says so.
 */
export interface ChartView {
  kind: "chart";
  chartType: ChartType;
  xField: string | null;
  yFields: string[];
  seriesField: string | null; // categorical column that splits into series
  thresholds: ChartThresholds | null;
}

export interface TableView {
  kind: "table";
  /** Result columns to show, in order; null means all of them. */
  columns: string[] | null;
}

/**
 * Rows grouped into columns by one field's value.
 *
 * Deliberately NOT the browse UI's kanban. That one pushes grouping into SQL
 * against a real table (listGroupedRows resolves a connection/schema/table and
 * fetches per group), which needs a primary key for row identity and an index
 * on the grouping column to be affordable. A block renders an arbitrary query
 * result: no PK, no indexes, and already capped at MAX_RESULT_ROWS. So this
 * groups client-side over the rows that came back, which means it shows "the
 * first N rows, grouped" whenever the result was truncated — the renderer says
 * so rather than implying it grouped everything.
 */
export interface KanbanView {
  kind: "kanban";
  /** Result column whose values become the columns. */
  groupBy: string;
  /** Result column shown as each card's heading; null uses the first column. */
  titleField: string | null;
  /**
   * Result column identifying a row — card keys, and what a click passes to
   * `linkTo`.
   *
   * Stated rather than assumed: a block renders an arbitrary SELECT, which has
   * no primary key and need not have selected one. Null falls back to the row's
   * position, which is stable enough to render but means a click can't identify
   * which row it was.
   */
  keyField: string | null;
}

/** Rows as cards. Same client-side, capped-result caveat as KanbanView. */
export interface GalleryView {
  kind: "gallery";
  titleField: string | null;
  /** Column holding an image URL, rendered as the card's thumbnail. */
  imageField: string | null;
  /** Additional columns listed on each card; empty means the first few. */
  fields: string[];
}

export interface RecordView {
  kind: "record";
  titleField?: string | null;
  subtitleField?: string | null;
  imageField?: string | null;
}

export type BlockView = ChartView | TableView | KanbanView | GalleryView | RecordView;

/**
 * Stable identifier for a view: its chart type, or "table".
 *
 * One string covers what several call sites each need — a React key, a lookup
 * into CHART_TYPES, and matching the AI's chartTypeHints (which is drawn from
 * the same vocabulary, table included).
 */
export function blockViewKey(view: BlockView): string {
  return view.kind === "chart" ? view.chartType : view.kind;
}

const VIEW_KIND_LABELS: Record<Exclude<BlockView["kind"], "chart">, string> = {
  table: "Table",
  kanban: "Kanban",
  gallery: "Gallery",
  record: "Details",
};

export function blockViewLabel(view: BlockView): string {
  return view.kind === "chart" ? CHART_TYPES[view.chartType].label : VIEW_KIND_LABELS[view.kind];
}

/** One block of a page: a query, and how to render what it returns. */
export interface BlockSpec {
  title: string;
  query: QuerySpec;
  view: BlockView;
  linkTo: ChartLinkTarget | null;
  // Server-side query-result cache TTL in seconds — null/0 means always
  // re-execute. Distinct from the dashboard's refreshSeconds, which only
  // controls how often the browser re-asks.
  cacheSeconds: number | null;
}

export interface Panel {
  id: string;
  dashboardId: string;
  spec: BlockSpec;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A collapsible section header on the grid — Grafana's dashboard row.
 *
 * A row is a band, not a container: it occupies one full-width grid slot at
 * `y`, and the panels "in" it are simply the ones sitting between it and the
 * next row down. Nothing about a panel records which row it belongs to, so
 * dragging a panel across a header re-homes it with no bookkeeping.
 *
 * That positional membership only holds while the panels are on the grid. A
 * collapsed row's panels are pulled out of the layout, everything below
 * compacts up over the space they left, and their stored y stops meaning
 * anything — so collapsing freezes the membership it computed into
 * `panelIds`, which is what expanding reads back. See lib/dashboard-rows.ts.
 */
export interface DashboardRow {
  id: string;
  title: string;
  /** Grid row the header sits on; it always spans all 12 columns, 1 high. */
  y: number;
  collapsed: boolean;
  /** Panels folded away by this row. Empty unless `collapsed`. */
  panelIds: string[];
}

// A dropdown option's displayed label can differ from the value actually
// substituted into SQL (e.g. label "Pending orders", value "pending").
export interface VariableOption {
  label: string;
  value: string;
}

// A "select" variable's option list either comes from a hand-typed list
// (static) or is fetched live via /api/query (query) — e.g. "every distinct
// status in the orders table" instead of an enum that goes stale. valueField
// is the output column substituted into SQL; labelField (defaults to
// valueField when null) is only for display, e.g. an id/name pair.
export type SelectSource =
  | { kind: "static"; options: VariableOption[] }
  | {
      kind: "query";
      target: QueryTarget;
      connections: string[];
      sql: string;
      dialect: SqlDialect;
      valueField: string | null;
      labelField: string | null;
    };

// Dashboard-wide filter, substituted into panel SQL via ${name} (or
// ${name.from}/${name.to} for a date range) before the panel's query runs —
// Grafana's own templating syntax. A small, deliberately curated set of
// prebuilt kinds — each fully realized — rather than a wide menu of thin
// variable stubs. name is the token used in SQL (${name}) — must stay
// identifier-shaped (\w+) since it's matched by that regex in
// substituteVariables. label is purely the human-readable text shown in the
// toolbar/settings list, so a variable can be named `status` but labeled
// "Order status".
export type DashboardVariable =
  | { name: string; label: string; type: "text"; value: string }
  | {
      name: string;
      label: string;
      type: "select";
      source: SelectSource;
      // The single-select value. Multi-select keeps its selection in `values`
      // instead — read both through selectedValues() rather than branching at
      // each call site, and see substituteVariables for why one string can't
      // serve both (a list has to reach SQL already quoted).
      value: string;
      // Absent means single-select, which is what every existing dashboard is.
      multi?: boolean;
      // Offers an "All" entry that stands for every option — expanded to the
      // full value list on the way into SQL, never a literal "all".
      includeAll?: boolean;
      allowEmpty?: boolean;
      values?: string[];
    }
  // from/to are "yyyy-MM-dd" when includeTime is false, "yyyy-MM-dd HH:mm"
  // when true — same fields, same ${name.from}/${name.to} tokens either way.
  | { name: string; label: string; type: "daterange"; from: string; to: string; includeTime: boolean };

/**
 * Dashboard-level toggles, stored as one JSON column rather than a column
 * each — see migration 0019. Anything that needs to be *filtered on* belongs
 * in a real column instead (owner_id, shared, tags all are).
 *
 * Every field is optional, and absent means the default. That's what keeps
 * adding one from being a migration: an older row simply has no key for it.
 */
export interface DashboardOptions {
  /**
   * Whether this dashboard offers the built-in date-range picker.
   *
   * Off by default, and that's the point: dashboards are generic now — most
   * are one saved result with no time dimension — so a range control pinned
   * to every toolbar would do nothing on the majority of them. Turned on in
   * Settings › Variables. A dashboard whose SQL references ${datetime} shows
   * the control regardless, so the token is never left without a way to set it.
   */
  showDatetime?: boolean;
  /**
   * The range the picker opens on, named by its quick-pick label ("Last 24
   * hours") rather than a stored from/to — a dashboard wants "the last day",
   * which has to be recomputed on each load, not the specific two days that
   * was true when someone set it.
   *
   * Absent or empty means the last 7 days, which is what every dashboard
   * opened on before this was settable. Only meaningful alongside `showDatetime` (or
   * SQL that references ${datetime}); a dashboard with no range picker has
   * nothing to open.
   */
  datetimeDefault?: string;
  /**
   * How the page arranges its blocks.
   *
   * "grid" (the default, and what every existing dashboard is) lays panels out
   * on the 12-column grid with drag/resize. "solo" gives one panel the whole
   * page — no grid, no drag — which is what a saved query or a kanban board
   * actually is: one result, wanting the room.
   *
   * An enum rather than a boolean, and "solo" rather than "list": the axis here
   * is many-versus-one, not 2D-versus-1D. A one-per-row "list" layout is a
   * plausible third value, and a boolean couldn't hold it.
   *
   * Presentation only. Storage, API, sharing, variables and export are
   * identical either way, and panels keep their x/y/w/h in single mode, so
   * switching back to grid is lossless. Adding a second panel promotes a solo
   * page to a grid automatically — the mode follows what the page *is* rather
   * than asking anyone to maintain it.
   */
  layout?: "grid" | "solo";
  /**
   * Collapsible section headers on the grid, in no particular order — `y` is
   * what orders them. Absent (the default, and what every existing dashboard
   * is) means one ungrouped grid, which is why this can't live in a column of
   * its own without a migration for rows nobody has yet.
   *
   * Grid-only: the solo layout has one panel and nothing to group.
   */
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
  // Visible to everyone when true (default); otherwise only its owner (or an
  // admin) can see/run/delete it. Mirrors SavedView's owner+shared model —
  // dashboards absorb saved queries, so they inherit the sharing rules saved
  // queries already had.
  shared: boolean;
  // Additional visibility for members of these teams, independent of
  // `shared` — a dashboard can be team-shared without being fully public, or
  // both at once. A list (not a single team) because a federated dashboard
  // can combine connections owned by different teams; each of them needs to
  // be shareable, not just one.
  teamIds: string[];
  // Freeform labels for grouping. A page can touch several connections at
  // once, so it has no single natural "home" the way a per-table SavedView
  // does; tags are how a large library stays browsable instead of one flat
  // pile.
  tags: string[];
  // Per-requesting-user pin state (dashboard_pins table) — stamped onto API
  // responses by the dashboards routes, absent in raw store reads.
  pinned?: boolean;
}
