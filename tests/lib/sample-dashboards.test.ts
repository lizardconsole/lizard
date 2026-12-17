import { describe, expect, test } from "vitest";
import { parseDashboardExport, rowsFromExport } from "@/lib/dashboard-export";
import { substituteVariables } from "@/lib/dashboard-variables";
import { guardSql } from "@/lib/guard/guard";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { dashboardVariableSchema } from "@/lib/schemas/dashboard";
import { CHART_TYPES, type DashboardVariable } from "@/lib/types";
import { ALL_VISUALIZATION_EXAMPLES, CLAUDE_SKILL_CONTENT, IDE_DASHBOARD_PROMPT } from "@/app/(app)/dashboards/samples/sample-data";

const SKILL_GENERATED_DASHBOARD_JSON = JSON.stringify({
  version: 1,
  name: "Fleet Commerce & Support Overview",
  refreshSeconds: 60,
  showDatetime: true,
  datetimeDefault: { from: "now-30d", to: "now" },
  variables: [
    {
      name: "status",
      label: "Ticket status",
      type: "select",
      source: {
        kind: "static",
        options: [
          { label: "Open", value: "open" },
          { label: "Pending", value: "pending" },
          { label: "Closed", value: "closed" },
        ],
      },
      value: "",
      multi: true,
      includeAll: true,
      allowEmpty: true,
      values: ["$__all"],
    },
    {
      name: "customer",
      label: "Customer",
      type: "autocomplete",
      target: "single",
      connections: ["users_service"],
      sql: "SELECT id AS value, name AS label, email AS description FROM public.customers [[WHERE name ILIKE '%${q}%']] ORDER BY name LIMIT 50",
      dialect: "postgres",
      valueField: "value",
      labelField: "label",
      descriptionField: "description",
      value: "",
      allowEmpty: true,
      limit: 50,
    },
  ],
  rows: [
    { title: "Executive KPIs", y: 0, collapsed: false },
    { title: "Trends & Breakdowns", y: 5, collapsed: false },
    { title: "Operations Queue", y: 14, collapsed: false },
  ],
  panels: [
    {
      x: 0,
      y: 1,
      w: 4,
      h: 4,
      row: 0,
      spec: {
        title: "Daily Revenue (USD)",
        query: {
          target: "single",
          connections: ["orders_service"],
          sql: "SELECT date_trunc('day', created_at)::date AS day, round(sum(total_cents) / 100.0, 2) AS revenue_usd FROM public.orders WHERE created_at BETWEEN '${datetime.from}' AND '${datetime.to}' [[AND customer_id = '${customer}']] GROUP BY 1 ORDER BY 1 ASC",
          dialect: "postgres",
        },
        view: {
          kind: "chart",
          chartType: "stat",
          yFields: ["revenue_usd"],
          thresholds: { warn: 2000, crit: 500, highIsBad: false },
        },
        cacheSeconds: 60,
      },
    },
    {
      x: 4,
      y: 1,
      w: 4,
      h: 4,
      row: 0,
      spec: {
        title: "Open Tickets",
        query: {
          target: "single",
          connections: ["support_service"],
          sql: "SELECT DATE(created_at) AS day, count(*) AS open_tickets FROM tickets WHERE status = 'open' AND created_at BETWEEN '${datetime.from}' AND '${datetime.to}' GROUP BY 1 ORDER BY 1 ASC",
          dialect: "mysql",
        },
        view: {
          kind: "chart",
          chartType: "stat",
          yFields: ["open_tickets"],
          thresholds: { warn: 50, crit: 100, highIsBad: true },
        },
      },
    },
    {
      x: 8,
      y: 1,
      w: 4,
      h: 4,
      row: 0,
      spec: {
        title: "Closed Ticket Ratio %",
        query: {
          target: "single",
          connections: ["support_service"],
          sql: "SELECT round(100.0 * sum(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) / count(*), 1) AS closed_pct FROM tickets",
          dialect: "mysql",
        },
        view: {
          kind: "chart",
          chartType: "gauge",
          yFields: ["closed_pct"],
          thresholds: { warn: 75, crit: 50, highIsBad: false },
        },
      },
    },
    {
      x: 0,
      y: 6,
      w: 8,
      h: 8,
      row: 1,
      spec: {
        title: "Daily Orders & Revenue",
        query: {
          target: "single",
          connections: ["orders_service"],
          sql: "SELECT date_trunc('day', created_at)::date AS day, round(sum(total_cents) / 100.0, 2) AS revenue_usd, count(*) AS orders FROM public.orders WHERE created_at BETWEEN '${datetime.from}' AND '${datetime.to}' GROUP BY 1 ORDER BY 1 ASC",
          dialect: "postgres",
        },
        view: {
          kind: "chart",
          chartType: "line",
          xField: "day",
          yFields: ["revenue_usd", "orders"],
        },
      },
    },
    {
      x: 8,
      y: 6,
      w: 4,
      h: 8,
      row: 1,
      spec: {
        title: "Tickets by Status",
        query: {
          target: "single",
          connections: ["support_service"],
          sql: "SELECT status, count(*) AS total FROM tickets WHERE created_at BETWEEN '${datetime.from}' AND '${datetime.to}' [[AND status IN (${status})]] GROUP BY status ORDER BY total DESC",
          dialect: "mysql",
        },
        view: {
          kind: "chart",
          chartType: "donut",
          xField: "status",
          yFields: ["total"],
        },
      },
    },
    {
      x: 0,
      y: 15,
      w: 6,
      h: 8,
      row: 2,
      spec: {
        title: "Support Queue",
        query: {
          target: "single",
          connections: ["support_service"],
          sql: "SELECT id, subject, status, created_at FROM tickets WHERE 1=1 [[AND status IN (${status})]] ORDER BY created_at DESC LIMIT 30",
          dialect: "mysql",
        },
        view: { kind: "kanban", groupBy: "status", titleField: "subject", keyField: "id" },
        linkTo: { connection: "support_service", table: "tickets", keyField: "id", keyColumn: "id" },
      },
    },
    {
      x: 6,
      y: 15,
      w: 6,
      h: 8,
      row: 2,
      spec: {
        title: "Recent Cross-DB Orders",
        query: {
          target: "federated",
          connections: ["orders_service", "users_service"],
          sql: "SELECT o.id AS order_id, c.name AS customer, round(o.total_cents / 100.0, 2) AS total_usd, o.created_at FROM orders_service.public.orders o JOIN users_service.public.customers c ON c.id = o.customer_id WHERE o.created_at BETWEEN '${datetime.from}' AND '${datetime.to}' [[AND c.id = '${customer}']] ORDER BY o.created_at DESC LIMIT 50",
          dialect: "duckdb",
        },
        view: { kind: "table" },
        linkTo: { connection: "orders_service", schema: "public", table: "orders", keyField: "order_id", keyColumn: "id" },
      },
    },
  ],
});

describe("dashboard visualizations & prompts", () => {
  test("covers all 12 chart types and 4 operational block views", () => {
    const ids = new Set(ALL_VISUALIZATION_EXAMPLES.map((v) => v.id));
    for (const chartType of Object.keys(CHART_TYPES)) {
      expect(ids.has(chartType)).toBe(true);
    }
    for (const viewKind of ["table", "kanban", "gallery", "record"]) {
      expect(ids.has(viewKind)).toBe(true);
    }
  });

  test("all visualization specs satisfy blockSpecSchema", () => {
    for (const viz of ALL_VISUALIZATION_EXAMPLES) {
      expect(() => blockSpecSchema.parse(viz.spec)).not.toThrow();
    }
  });

  test("IDE prompt and Claude skill include visualization selection guidance", () => {
    expect(IDE_DASHBOARD_PROMPT).toContain("lizard-dashboard.json");
    expect(IDE_DASHBOARD_PROMPT).toContain("best visualization for each use case");
    expect(CLAUDE_SKILL_CONTENT).toContain("name: lizard-dashboard");
    expect(CLAUDE_SKILL_CONTENT).toContain("Choosing the Best Visualization for Each Use Case");
  });

  test("skill-crafted DashboardExport v1 passes import schemas, row packing, variable substitution, and guardSql", () => {
    const parsed = parseDashboardExport(SKILL_GENERATED_DASHBOARD_JSON);
    expect(parsed.panels).toHaveLength(7);

    const parsedVars = parsed.variables.map((v) => dashboardVariableSchema.parse(v) as DashboardVariable);
    const createdIds = parsed.panels.map((_, i) => `p-${i}`);
    const rows = rowsFromExport(parsed, createdIds);
    expect(rows).toHaveLength(3);

    const emptyProbeVars: DashboardVariable[] = [
      ...parsedVars,
      { name: "datetime", label: "Date range", type: "daterange", from: "2026-11-17", to: "2026-12-17", includeTime: true },
    ];
    const activeProbeVars: DashboardVariable[] = [
      { ...(parsedVars[0] as Extract<DashboardVariable, { type: "select" }>), values: ["open", "pending"] },
      { ...(parsedVars[1] as Extract<DashboardVariable, { type: "autocomplete" }>), value: "42" },
      { name: "datetime", label: "Date range", type: "daterange", from: "2026-11-17", to: "2026-12-17", includeTime: true },
    ];

    for (const panel of parsed.panels) {
      const spec = blockSpecSchema.parse(panel.spec);
      expect(panel.x + panel.w).toBeLessThanOrEqual(12);
      expect(panel.h).toBeGreaterThanOrEqual(3);

      const dialect = spec.query.dialect;
      if (dialect !== "mongo") {
        const sqlWhenEmpty = substituteVariables(spec.query.sql, emptyProbeVars, dialect);
        const sqlWhenFilled = substituteVariables(spec.query.sql, activeProbeVars, dialect);
        expect(sqlWhenEmpty).not.toContain("[[");
        expect(sqlWhenFilled).not.toContain("[[");
        expect(() => guardSql(sqlWhenEmpty, dialect)).not.toThrow();
        expect(() => guardSql(sqlWhenFilled, dialect)).not.toThrow();
      }
    }
  });
});
