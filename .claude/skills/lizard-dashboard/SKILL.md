---
name: lizard-dashboard
description: Complete specification and workflow for designing, generating, and importing Lizard dashboards (`DashboardExport` v1 JSON). Use when creating Lizard dashboards, writing panel `BlockSpec` definitions, configuring ECharts/table/kanban/gallery/record views, setting up variables or collapsible rows, or exporting/importing dashboards via `/dashboards/import` or `/api/dashboards/import`.
---

# Lizard Dashboard & Import Structure Skill

Use this skill whenever you need to design, generate, validate, or import dashboards for **Lizard**.

## Ways to Create a Dashboard in Lizard

1. **JSON Import UI (`/dashboards/import`)** — Paste `DashboardExport` v1 JSON or drop a `.json` file. Creates a new dashboard via `POST /api/dashboards/import`.
2. **Replace Existing Dashboard JSON (`/dashboards/[id]/settings?tab=json`)** — Edit, paste, or upload `DashboardExport` v1 JSON to overwrite settings, variables, rows, and all panels of an existing dashboard.
3. **Manual Builder (`/dashboards` → New dashboard → Edit mode)** — Add panels via **Describe it** (AI panel builder via `POST /api/ai/chart`) or **Write a query** (`QueryComposer` supporting SQL, MongoDB shell, and DuckDB federation).
4. **Full AI Dashboard Generation (`/dashboards/generate`)** — Two-stage pipeline (`POST /api/ai/dashboard/outline` → parallel `POST /api/ai/dashboard/panel` → `packPanels` → `POST /api/dashboards/import`).
5. **Duplicate (`/dashboards/[id]` → Edit mode → Duplicate)** — Calls `POST /api/dashboards/[id]/duplicate`.
6. **From Version History (`/dashboards/[id]/settings?tab=history`)** — Restore any of the last 100 snapshots or click **New dashboard** to clone a snapshot.
7. **Copy & Paste Panels** — Copy a single panel (`PanelWithSpec` JSON) via the panel `⋮` menu (**Copy panel**) and paste with `Ctrl/Cmd+V` or **Paste panel** in edit mode on any dashboard.
8. **API Endpoints**:
   - `POST /api/dashboards` — create empty dashboard
   - `POST /api/dashboards/import` — import full `DashboardExport` v1 payload
   - `POST /api/dashboards/[id]/panels` — add single panel (`{ id: uuid, spec, pos }`)
   - `POST /api/dashboards/from-query` — create single-panel dashboard (`{ name, spec, shared?, tags?, teamIds? }`)

---

## Dashboard Import JSON Structure (`DashboardExport` v1)

Every imported `.json` file MUST conform to `dashboardExportSchema` (`lib/dashboard-export.ts`), `dashboardVariableSchema` (`lib/schemas/dashboard.ts`), and `blockSpecSchema` (`lib/schemas/block-spec.ts`):

```json
{
  "version": 1,
  "name": "Executive Revenue & Operations",
  "refreshSeconds": 60,
  "showDatetime": true,
  "datetimeDefault": { "from": "now-30d", "to": "now" },
  "variables": [],
  "rows": [{ "title": "Key Metrics", "y": 0, "collapsed": false }],
  "panels": [
    {
      "x": 0,
      "y": 1,
      "w": 4,
      "h": 4,
      "row": 0,
      "spec": {
        "title": "Total Revenue",
        "query": {
          "target": "single",
          "connections": ["orders_service"],
          "sql": "SELECT sum(total_cents) / 100.0 AS revenue FROM public.orders WHERE created_at BETWEEN '${datetime.from}' AND '${datetime.to}'",
          "dialect": "postgres"
        },
        "view": {
          "kind": "chart",
          "chartType": "stat",
          "yFields": ["revenue"],
          "thresholds": { "warn": 5000, "crit": 1000, "highIsBad": false }
        },
        "cacheSeconds": 60
      }
    }
  ]
}
```

### Top-Level Fields

| Field             | Type                                       | Required | Rules / Notes                                                                                                                                                                                   |
| ----------------- | ------------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`         | `1`                                        | Yes      | Must be literal integer `1`.                                                                                                                                                                    |
| `name`            | `string`                                   | Yes      | Non-empty dashboard title (`min(1)`).                                                                                                                                                           |
| `refreshSeconds`  | `number \| null`                           | Yes      | Auto-refresh interval in seconds (UI presets: `null`, `5`, `10`, `30`, `60`, `300`).                                                                                                            |
| `showDatetime`    | `boolean`                                  | No       | Shows the global date-range picker in the toolbar (also auto-shown if any panel uses `${datetime.from}` / `${datetime.to}`).                                                                    |
| `datetimeDefault` | `{ from, to } \| { value?, unit } \| null` | No       | Default range, e.g. `{ "from": "now-30d", "to": "now" }` or `{ "value": 7, "unit": "days" }`. Units: `minutes`, `hours`, `days`, `weeks`, `months`, `years`, `today`, `this_year`, `last_year`. |
| `variables`       | `DashboardVariable[]`                      | Yes      | Array of filter controls (may be `[]`).                                                                                                                                                         |
| `rows`            | `RowExport[]`                              | No       | Collapsible row dividers: `{ title: string, y: number, collapsed: boolean }`.                                                                                                                   |
| `panels`          | `PanelExport[]`                            | Yes      | Array of grid panels (`x`, `y`, `w`, `h`, optional `row` index, and `spec`).                                                                                                                    |

---

## Grid Layout & Collapsible Rows Rules

- **12-column grid** (`x`: `0`–`11`, `w`: `1`–`12`, `x + w <= 12`).
- **Row height** is `40px` per unit; minimum panel height is `h: 3` (`120px`).
- Recommended sizes:
  - `stat` / `gauge`: `w: 3` or `4`, `h: 3` or `4`
  - `line` / `area` / `bar` / `pie` / `donut` / `scatter` / `heatmap`: `w: 6` (or `4`/`12`), `h: 7`–`9`
  - `table` / `kanban` / `gallery` / `record`: `w: 6` or `12`, `h: 8`–`12`
- **Collapsible Rows (`rows` + `panel.row`):**
  - Each `rows[i]` occupies `h: 1` full-width (`x: 0, w: 12`) at its `y` coordinate.
  - Panels placed inside row `i` MUST have `y` greater than `rows[i].y` (and less than `rows[i+1].y`), and set `"row": i` (0-based index into `rows`).

---

## Choosing the Best Visualization for Each Use Case

Pick the visualization from the data shape and business question — never force a chart type that fights the data:

| Use Case / Data Shape                                          | Best Visualization               | Why & Required Setup                                                                                                                                                                                    |
| -------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Headline KPI + recent trend (revenue, signups, orders)         | `stat`                           | Use `ORDER BY date ASC` so `rows.at(-1)` is latest; returns `>1` rows to auto-render `% delta` + sparkline. Alias with clear unit (`revenue_usd`). Set `highIsBad: true` for errors/latency/open queue. |
| Bounded 0–100% score / SLA compliance / quota                  | `gauge`                          | Reads `rows[0]`. Add `thresholds: { warn, crit, highIsBad }` for green/amber/red bands.                                                                                                                 |
| Trend over time (1–6 metrics or split by category)             | `line` / `area` / `area-stacked` | Use ISO dates on `xField` (`date_trunc('day', ...)::date` or `DATE(...)`) so Lizard auto-enables drag-to-brush time filtering. Use `area-stacked` for part-to-whole over time (`<=6` series).           |
| Categorical comparison (short labels, `<=8` buckets)           | `bar`                            | Vertical bars. Name matching dashboard variable `name === xField` so clicking a bar cross-filters!                                                                                                      |
| Ranked Top-N or long category labels (`>8` items)              | `bar-horizontal`                 | Prevents cramped rotated X labels; `ORDER BY metric DESC LIMIT 10`.                                                                                                                                     |
| Category split by sub-category (`<=6` series)                  | `bar-stacked`                    | `xField` + `yFields` (1) + `seriesField`.                                                                                                                                                               |
| Share of whole (`<=8` categories, 1 positive measure)          | `donut` / `pie`                  | Never exceed 8 slices — switch to `bar-horizontal` if `>8` categories. Clickable for cross-filtering when `var.name === xField`.                                                                        |
| 2D density / schedule / cohort matrix                          | `heatmap`                        | `xField` (up to 60) × `seriesField` (Y-axis, up to 30) × `yFields[0]`. Great for day-of-week × hour-of-day load.                                                                                        |
| Correlation / outlier spread between two dimensions            | `scatter`                        | `xField` + `yFields`. Time-brushable when `xField` is temporal.                                                                                                                                         |
| Active workflow / status queue (`<=12` statuses)               | `kanban`                         | `groupBy` low-cardinality status column (`open`, `pending`, `closed`). Add `linkTo` for click-to-open records.                                                                                          |
| Entities with thumbnails / avatars (`avatar_url`, `image_url`) | `gallery`                        | `titleField` + `imageField` + `fields` (`<=3` summary columns) + `linkTo`.                                                                                                                              |
| Single highlighted entity / latest urgent item                 | `record`                         | `LIMIT 1`. Renders boolean pills, clickable URLs, and formatted JSON blocks.                                                                                                                            |
| Detailed records / audit / recent orders                       | `table`                          | `LIMIT 50`. Add `linkTo` so clicking any row opens its record detail page.                                                                                                                              |

### Layout & Dashboard Design Quality Rules

- **Top-to-bottom visual hierarchy:**
  - **Row 0 (`y: 0`, height `1`):** Executive KPIs (`3`–`4` `stat` / `gauge` cards at `w: 3` or `4`, `h: 4`, `y: 1`).
  - **Row 1 (`y: 5`, height `1`):** Trends & Breakdowns (e.g., `line`/`area-stacked` at `w: 6` or `8`, `h: 8` + `donut`/`bar-horizontal` at `w: 4` or `6`, `h: 8`).
  - **Row 2 (`y: 14`, height `1`):** Operational Detail (`table`, `kanban`, `gallery`, or `record` at `w: 6` or `12`, `h: 8`–`10`).
- **No redundant panels:** Do not repeat the same breakdown as both a `pie` and a `bar`.
- **Cross-filtering alignment:** If a dashboard has a variable `status` and a chart groups by `status`, set `xField: "status"` so clicking slices/bars filters the dashboard.

## All 16 Panel Visualizations (`spec.view`)

### 1. Charts (`view.kind = "chart"`, 12 `chartType` values)

```ts
{
  kind: "chart",
  chartType: "line" | "area" | "area-stacked" | "bar" | "bar-stacked" | "bar-horizontal" | "scatter" | "pie" | "donut" | "heatmap" | "gauge" | "stat",
  xField?: string,       // required for all except "stat" and "gauge"
  yFields: string[],     // 1–6 fields for axis/scatter; exact 1 field for pie/donut/heatmap/gauge/stat
  seriesField?: string,  // optional split-by column (when yFields.length === 1), or Y-axis category for "heatmap"
  thresholds?: {         // optional, used by "stat" and "gauge"
    warn?: number,
    crit?: number,
    highIsBad: boolean
  }
}
```

**Chart-specific behavior:**

- `line`, `area`, `area-stacked`, `scatter`: Temporal `xField` values are auto-sorted chronologically and support **drag-to-brush time range selection** when `datetime` is active.
- `bar`, `bar-stacked`, `bar-horizontal`, `pie`, `donut`: Clicking a bar/slice triggers **cross-filtering** if a dashboard variable has `name === xField`. `pie` and `donut` render up to 8 categories.
- `heatmap`: `xField` (max 60 categories) × `seriesField` (Y categories, max 30) × `yFields[0]` (intensity).
- `stat`: Displays the **last row's** (`rows.at(-1)`) `yFields[0]` value, colored by `thresholds`. If `> 1` rows are returned (ordered chronologically), automatically displays a **% delta badge** (first vs last row) and an **inline area sparkline**. `thresholds.highIsBad` controls **both** threshold colors and delta badge color (defaults to `false` if omitted — set `highIsBad: true` for errors, latency, or open tickets).
- `gauge`: Displays `rows[0][yFields[0]]` on a segmented radial arc (`0`–`100` or `1.25×` value) colored by `thresholds`.

### 2. Table (`view.kind = "table"`)

```json
{ "kind": "table", "columns": ["id", "name", "status", "total"] }
```

- `columns` is optional (omit to show all returned columns). Renders up to 50 rows with row-detail JSON modal.

### 3. Kanban Board (`view.kind = "kanban"`)

```json
{ "kind": "kanban", "groupBy": "status", "titleField": "subject", "keyField": "id" }
```

- `groupBy` is required (works best with ≤12 distinct values). Remaining columns render as card metadata.

### 4. Card Gallery (`view.kind = "gallery"`)

```json
{ "kind": "gallery", "titleField": "name", "imageField": "avatar_url", "fields": ["email", "country"] }
```

- `fields` is required (`string[]`, can be `[]` to auto-pick up to 3 fields). `imageField` renders thumbnails if URLs are present.

### 5. Single-Record Details (`view.kind = "record"`)

```json
{ "kind": "record", "titleField": "name", "subtitleField": "email", "imageField": "avatar_url" }
```

- Renders the first row (`rows[0]`) as a rich 2-column detail card with boolean badges, clickable URLs, formatted JSON blocks, and copy buttons.

### Optional Panel Fields (`spec.linkTo` & `spec.cacheSeconds`)

- `linkTo` _(for non-chart views to drill into `/browse/.../record`)_:
  ```json
  { "connection": "orders_service", "schema": "public", "table": "orders", "keyField": "order_id", "keyColumn": "id" }
  ```
- `cacheSeconds`: Integer `0`–`3600` (server result cache TTL in seconds).

---

## Query Spec & Dialect Rules (`spec.query`)

```json
{
  "target": "single" | "federated",
  "connections": ["conn_name"],
  "sql": "SELECT ...",
  "dialect": "postgres" | "mysql" | "duckdb" | "mongo"
}
```

- **PostgreSQL (`target: "single"`, `dialect: "postgres"`):** Qualify tables as `schema.table` (e.g., `public.orders`). Single `SELECT` only, no trailing semicolon, no comments.
- **MySQL (`target: "single"`, `dialect: "mysql"`):** Use bare `table` names without a database prefix. Single `SELECT` only, no trailing semicolon.
- **DuckDB File Connection (`target: "single"`, `dialect: "duckdb"`):** Use `table` or `connection.table`.
- **Cross-DB Federation (`target: "federated"`, `dialect: "duckdb"`):** When `connections.length > 1` (or joining across Postgres/MySQL/Mongo/files), qualify every table as `connection.<schema_or_db>.table` (Postgres: `conn.public.table`; MySQL: `conn.<mysql_database>.table`; Mongo: `conn.<db>.<collection>`; file connections: `conn.table`).
- **MongoDB Native (`target: "single"`, `dialect: "mongo"`):** Read-only shell syntax (`db.coll.aggregate([...])`, `find()`, `countDocuments()`, `distinct()`). After `$group`, always `$project` `_id` into named top-level fields (`{ $project: { _id: 0, status: "$_id", total: 1 } }`). No `$out`, `$merge`, `$where`, or `$function`.

---

## Variables & Filtering (`variables[]`)

Variable `name` must match `/^[a-zA-Z][a-zA-Z0-9_]*$/` (avoid reserved names `datetime` and `q`).

1. **Text (`type: "text"`):**
   `{ "name": "country", "label": "Country", "type": "text", "value": "" }`
2. **Select — Static (`type: "select"`, `source.kind: "static"`):**
   ```json
   {
     "name": "status",
     "label": "Status",
     "type": "select",
     "source": {
       "kind": "static",
       "options": [
         { "label": "Paid", "value": "paid" },
         { "label": "Pending", "value": "pending" }
       ]
     },
     "value": "",
     "multi": true,
     "includeAll": true,
     "allowEmpty": true,
     "values": ["$__all"]
   }
   ```
3. **Select — Query-Backed (`type: "select"`, `source.kind: "query"`):**
   ```json
   {
     "name": "category",
     "label": "Category",
     "type": "select",
     "source": {
       "kind": "query",
       "target": "single",
       "connections": ["orders_service"],
       "sql": "SELECT DISTINCT category AS value, category AS label FROM public.products ORDER BY 1",
       "dialect": "postgres",
       "valueField": "value",
       "labelField": "label"
     },
     "value": "",
     "multi": false,
     "includeAll": false,
     "allowEmpty": true,
     "values": []
   }
   ```
4. **Autocomplete (`type: "autocomplete"`):**
   ```json
   {
     "name": "customer_id",
     "label": "Customer",
     "type": "autocomplete",
     "target": "single",
     "connections": ["users_service"],
     "sql": "SELECT id AS value, name AS label, email AS description FROM public.customers [[WHERE name ILIKE '%${q}%' OR email ILIKE '%${q}%']] ORDER BY name LIMIT 50",
     "dialect": "postgres",
     "valueField": "value",
     "labelField": "label",
     "descriptionField": "description",
     "value": "",
     "allowEmpty": true,
     "limit": 50
   }
   ```
5. **Custom Date Range (`type: "daterange"`):**
   `{ "name": "window", "label": "Window", "type": "daterange", "from": "now-7d", "to": "now", "includeTime": true }`

### Token Substitution & Optional `[[ ... ]]` Clauses

- **Date ranges:** Always quote `'${datetime.from}'` and `'${datetime.to}'` in SQL (`created_at BETWEEN '${datetime.from}' AND '${datetime.to}'`), or `ISODate('${datetime.from}')` in MongoDB.
- **Single-value variables (`text`, single `select`, `autocomplete`):** Substituted unquoted — wrap in single quotes yourself (`status = '${status}'`).
- **Multi-select (`multi: true`):** Substituted as pre-quoted comma-separated list (`status IN (${status})`, or `{ status: { $in: [${status}] } }` in Mongo).
  - `"values": ["$__all"]` is required whenever `"multi": true` and `"includeAll": true` so the dashboard opens with All selected (otherwise Zod defaults `values` to `[]`).
- **Optional clauses `[[ ... ]]`:** Wrap any optional filter predicate in `[[ ... ]]` (e.g., `WHERE 1=1 [[AND status = '${status}']] [[AND customer_id = '${customer_id}']]`, or in MongoDB `[[ { $match: { status: '${status}' } }, ]]`). If the variable is empty or `"$__all"`, the entire `[[ ... ]]` block is stripped cleanly.

---

## Validation Checklist Before Returning JSON

1. `version` is `1`, `name` is non-empty, `refreshSeconds` is `number | null`, `variables` is an array.
2. Every panel has `x` (`0..11`), `y` (`>= 0`), `w` (`1..12`, `x + w <= 12`), `h` (`>= 3`), and valid `spec`.
3. If `rows` are present, panels belonging to `rows[i]` have `"row": i` and `y > rows[i].y`.
4. Every SQL query is a single `SELECT` (no `;`, no `--` or `/* */` comments), uses correct table qualification for its `dialect`/`target`, and wraps optional filters in `[[ ... ]]`.
5. Every `chart` view's `xField`, `yFields`, and `seriesField` exactly match the SQL output column aliases (and `singleValueField` charts `pie`, `donut`, `heatmap`, `gauge`, `stat` have `yFields.length === 1`).
6. No variable is named `datetime` or `q`.
