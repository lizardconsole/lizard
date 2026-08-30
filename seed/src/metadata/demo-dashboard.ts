// A demo admin account (dashboards need a real owner_id — the `users` table
// has no account on a fresh `docker compose up`) plus as many dashboards as
// the enabled connections support: several single-connection dashboards per
// SQL-capable connection that's actually enabled, plus one federated
// dashboard per cross-engine virtual FK where both sides are enabled.
//
// Mongo connections (events_service) have no SQL dialect at all (see
// app/api/database/registry.ts: `dialect: null`) — a single-connection panel
// against one isn't possible, only a federated query routed through DuckDB
// is (`target: "federated"` doesn't actually require more than one
// connection — see the page_views-by-path panel below, which is federated
// but touches only events_service, purely to get SQL access to Mongo at
// all). events_service therefore only ever appears in federated dashboards.
//
// All SQL below was run directly against the live fleet before being
// committed here, including the exact table-qualification DuckDB's
// postgres/mysql/mongo ATTACH extensions expect for a federated query
// (`<connection name>.<database name>.<table>` for every non-Postgres
// engine, matching the synthetic-schema convention virtual-fks.ts already
// uses) — none of this is guesswork.
import { getDb, hashPassword, newId } from "../lib/sqlite.js";

const DEMO_EMAIL = "demo@lizard.local";
const DEMO_PASSWORD = "lizard-demo";

type ViewSpec =
  | {
      kind: "chart";
      chartType: string;
      xField: string | null;
      yFields: string[];
      seriesField: string | null;
      thresholds: null;
    }
  | { kind: "table"; columns: string[] | null };

interface BlockSpec {
  title: string;
  query: { target: "single" | "federated"; connections: string[]; sql: string; dialect: string };
  view: ViewSpec;
  linkTo: null;
  cacheSeconds: null;
}

interface PanelDef {
  title: string;
  sql: string;
  dialect: string;
  view: ViewSpec;
}

interface DashboardDef {
  name: string;
  target: "single" | "federated";
  connections: string[];
  panels: PanelDef[];
}

function chart(chartType: string, xField: string | null, yField: string): ViewSpec {
  return { kind: "chart", chartType, xField, yFields: [yField], seriesField: null, thresholds: null };
}

// stat/gauge take no xField — the query returns exactly one row, one column.
function stat(yField: string): ViewSpec {
  return chart("stat", null, yField);
}

function table(): ViewSpec {
  return { kind: "table", columns: null };
}

// One or more single-connection dashboard definitions per connection this
// seeder knows the schema of. Keyed by connection name; only ever used for
// connections actually present in `byName` (i.e. actually enabled).
const SINGLE_CONNECTION_DASHBOARDS: Record<
  string,
  { dialect: string; dashboards: Omit<DashboardDef, "target" | "connections">[] }
> = {
  users_service: {
    dialect: "postgres",
    dashboards: [
      {
        name: "users_service: customers",
        panels: [
          {
            title: "Total customers",
            sql: "SELECT count(*) AS n FROM customers",
            dialect: "postgres",
            view: stat("n"),
          },
          {
            title: "Customers by country",
            sql: "SELECT country, count(*) AS n FROM customers GROUP BY 1 ORDER BY n DESC",
            dialect: "postgres",
            view: chart("donut", "country", "n"),
          },
          {
            title: "Newest customers",
            sql: "SELECT id, name, email, country, created_at FROM customers ORDER BY created_at DESC LIMIT 20",
            dialect: "postgres",
            view: table(),
          },
        ],
      },
      {
        name: "users_service: leads",
        panels: [
          { title: "Total leads", sql: "SELECT count(*) AS n FROM crm.leads", dialect: "postgres", view: stat("n") },
          {
            title: "Leads by status",
            sql: "SELECT status, count(*) AS n FROM crm.leads GROUP BY 1 ORDER BY n DESC",
            dialect: "postgres",
            view: chart("pie", "status", "n"),
          },
          {
            title: "Leads by source",
            sql: "SELECT source, count(*) AS n FROM crm.leads WHERE source IS NOT NULL GROUP BY source ORDER BY n DESC",
            dialect: "postgres",
            view: chart("bar-horizontal", "source", "n"),
          },
        ],
      },
    ],
  },
  orders_service: {
    dialect: "postgres",
    dashboards: [
      {
        name: "orders_service: orders",
        panels: [
          {
            title: "Total revenue",
            sql: "SELECT sum(total_cents) AS revenue_cents FROM orders",
            dialect: "postgres",
            view: stat("revenue_cents"),
          },
          { title: "Total orders", sql: "SELECT count(*) AS n FROM orders", dialect: "postgres", view: stat("n") },
          {
            title: "Orders over time",
            sql: "SELECT date_trunc('day', created_at)::date AS day, count(*) AS n FROM orders GROUP BY 1 ORDER BY 1",
            dialect: "postgres",
            view: chart("line", "day", "n"),
          },
          {
            title: "Largest orders",
            sql: "SELECT id, customer_id, total_cents, created_at FROM orders ORDER BY total_cents DESC LIMIT 20",
            dialect: "postgres",
            view: table(),
          },
        ],
      },
      {
        name: "orders_service: products",
        panels: [
          { title: "Total products", sql: "SELECT count(*) AS n FROM products", dialect: "postgres", view: stat("n") },
          {
            title: "Top products by revenue",
            sql: "SELECT p.name, sum(oi.qty * oi.unit_price_cents) AS revenue_cents FROM order_items oi JOIN products p ON p.id = oi.product_id GROUP BY p.name ORDER BY revenue_cents DESC LIMIT 10",
            dialect: "postgres",
            view: chart("bar-horizontal", "name", "revenue_cents"),
          },
          {
            title: "Product catalog",
            sql: "SELECT name, price_cents FROM products ORDER BY price_cents DESC LIMIT 30",
            dialect: "postgres",
            view: table(),
          },
        ],
      },
    ],
  },
  support_service: {
    dialect: "mysql",
    dashboards: [
      {
        name: "support_service: tickets",
        panels: [
          {
            title: "Open tickets",
            sql: "SELECT count(*) AS n FROM tickets WHERE status = 'open'",
            dialect: "mysql",
            view: stat("n"),
          },
          {
            title: "Tickets by status",
            sql: "SELECT status, count(*) AS n FROM tickets GROUP BY status ORDER BY n DESC",
            dialect: "mysql",
            view: chart("pie", "status", "n"),
          },
          {
            title: "Tickets over time",
            sql: "SELECT DATE(created_at) AS day, count(*) AS n FROM tickets GROUP BY day ORDER BY day",
            dialect: "mysql",
            view: chart("area", "day", "n"),
          },
          {
            title: "Recent tickets",
            sql: "SELECT id, subject, status, created_at FROM tickets ORDER BY created_at DESC LIMIT 20",
            dialect: "mysql",
            view: table(),
          },
        ],
      },
    ],
  },
  // Pagila/Sakila share the same well-known DVD-rental schema (`film.rating`
  // is a G/PG/PG-13/R/NC-17 enum) — only ever used if SEED_PAGILA/SEED_SAKILA
  // is on, since they're opt-in (large fetched downloads).
  pagila: {
    dialect: "postgres",
    dashboards: [
      {
        name: "pagila: overview",
        panels: [
          { title: "Total films", sql: "SELECT count(*) AS n FROM film", dialect: "postgres", view: stat("n") },
          {
            title: "Films by rating",
            sql: "SELECT rating, count(*) AS n FROM film GROUP BY rating ORDER BY n DESC",
            dialect: "postgres",
            view: chart("donut", "rating", "n"),
          },
          {
            title: "Film catalog",
            sql: "SELECT title, release_year, rating, rental_rate FROM film ORDER BY title LIMIT 50",
            dialect: "postgres",
            view: table(),
          },
        ],
      },
    ],
  },
  sakila: {
    dialect: "mysql",
    dashboards: [
      {
        name: "sakila: overview",
        panels: [
          { title: "Total films", sql: "SELECT count(*) AS n FROM film", dialect: "mysql", view: stat("n") },
          {
            title: "Films by rating",
            sql: "SELECT rating, count(*) AS n FROM film GROUP BY rating ORDER BY n DESC",
            dialect: "mysql",
            view: chart("donut", "rating", "n"),
          },
          {
            title: "Film catalog",
            sql: "SELECT title, release_year, rating, rental_rate FROM film ORDER BY title LIMIT 50",
            dialect: "mysql",
            view: table(),
          },
        ],
      },
    ],
  },
};

// One federated dashboard per cross-engine virtual FK (see virtual-fks.ts) —
// each keyed on the "from" connection and only created when it's enabled
// (users_service, the "to" side every one of these points at, is checked
// separately as a hard requirement for the whole function). Each gets an
// aggregate chart plus a joined-rows table, except events_service (Mongo),
// which gets an aggregate-by-country panel plus a same-connection
// "federated" panel — the only way to get SQL access to Mongo at all — for
// the one dimension a join to customers doesn't add: views by path.
const FEDERATED_DASHBOARDS: {
  name: string;
  fromConn: string;
  fromSchema: string;
  fromTable: string;
  aggPanelTitle: string;
  aggChartType: string;
  yField: string;
  yExpr: string;
  secondPanel: (
    fromConn: string,
    fromSchema: string,
    fromTable: string,
  ) => { title: string; sql: string; view: ViewSpec };
}[] = [
  {
    name: "Federated: orders → customers",
    fromConn: "orders_service",
    fromSchema: "public",
    fromTable: "orders",
    aggPanelTitle: "Revenue by country",
    aggChartType: "bar",
    yField: "revenue_cents",
    yExpr: "sum(f.total_cents)",
    secondPanel: (fromConn, fromSchema, fromTable) => ({
      title: "Recent orders",
      sql: `SELECT c.name, c.country, f.id AS order_id, f.total_cents, f.created_at
        FROM ${fromConn}.${fromSchema}.${fromTable} f
        JOIN users_service.public.customers c ON c.id = f.customer_id
        ORDER BY f.created_at DESC LIMIT 20`,
      view: table(),
    }),
  },
  {
    name: "Federated: tickets → customers",
    fromConn: "support_service",
    fromSchema: "support_service",
    fromTable: "tickets",
    aggPanelTitle: "Tickets by country",
    aggChartType: "donut",
    yField: "n",
    yExpr: "count(f.id)",
    secondPanel: (fromConn, fromSchema, fromTable) => ({
      title: "Recent tickets",
      sql: `SELECT c.name, c.country, f.subject, f.status, f.created_at
        FROM ${fromConn}.${fromSchema}.${fromTable} f
        JOIN users_service.public.customers c ON c.id = f.customer_id
        ORDER BY f.created_at DESC LIMIT 20`,
      view: table(),
    }),
  },
  {
    name: "Federated: page_views → customers",
    fromConn: "events_service",
    fromSchema: "events_service",
    fromTable: "page_views",
    aggPanelTitle: "Page views by country",
    aggChartType: "bar-horizontal",
    yField: "n",
    yExpr: "count(f.customer_id)",
    secondPanel: (fromConn, fromSchema, fromTable) => ({
      title: "Page views by path",
      sql: `SELECT path, count(*) AS n FROM ${fromConn}.${fromSchema}.${fromTable} GROUP BY path ORDER BY n DESC`,
      view: chart("bar", "path", "n"),
    }),
  },
];

export function seedDemoDashboard(byName: Map<string, string>): void {
  if (!byName.has("users_service")) {
    console.log("[seed] dashboards: users_service not seeded, skipping (every dashboard here needs it)");
    return;
  }

  const db = getDb();

  const existingUser = db.prepare("SELECT id FROM users WHERE email = ?").get(DEMO_EMAIL) as { id: string } | undefined;
  let userId: string;
  if (existingUser) {
    userId = existingUser.id;
    console.log(`[seed] demo user ${DEMO_EMAIL}: already exists, skipping`);
  } else {
    userId = newId();
    db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, ?, ?, 'admin')").run(
      userId,
      DEMO_EMAIL,
      "Demo Admin",
      hashPassword(DEMO_PASSWORD),
    );
    console.log(`[seed] demo user ${DEMO_EMAIL}: created`);
  }

  const insertDashboard = db.prepare(
    "INSERT INTO dashboards (id, name, owner_id, shared, variables, options) VALUES (?, ?, ?, 1, '[]', '{}')",
  );
  const insertPanel = db.prepare(
    "INSERT INTO panels (id, dashboard_id, chart_spec, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const findDashboard = db.prepare("SELECT id FROM dashboards WHERE name = ?");

  function createDashboard(def: DashboardDef): void {
    if (findDashboard.get(def.name)) {
      console.log(`[seed] dashboard "${def.name}": already exists, skipping`);
      return;
    }
    const dashboardId = newId();
    insertDashboard.run(dashboardId, def.name, userId);

    // Simple row-packing left-to-right in a 12-column grid: a stat tile is
    // small (no axes to draw) at 1/3 width, everything else half-width — so
    // 3 stats can share a row, or 2 charts/tables, wrapping once a panel
    // wouldn't fit in what's left of the current row.
    const GRID_COLS = 12;
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    def.panels.forEach((panel) => {
      const spec: BlockSpec = {
        title: panel.title,
        query: { target: def.target, connections: def.connections, sql: panel.sql, dialect: panel.dialect },
        view: panel.view,
        linkTo: null,
        cacheSeconds: null,
      };
      const isStat = panel.view.kind === "chart" && panel.view.chartType === "stat";
      const w = isStat ? 4 : 6;
      const h = isStat ? 4 : 8;
      if (x + w > GRID_COLS) {
        x = 0;
        y += rowHeight;
        rowHeight = 0;
      }
      insertPanel.run(newId(), dashboardId, JSON.stringify(spec), x, y, w, h);
      x += w;
      rowHeight = Math.max(rowHeight, h);
    });
    console.log(`[seed] dashboard "${def.name}": created with ${def.panels.length} panels`);
  }

  // Several dashboards per enabled, SQL-capable connection.
  for (const [connName, group] of Object.entries(SINGLE_CONNECTION_DASHBOARDS)) {
    if (!byName.has(connName)) continue;
    for (const dashboard of group.dashboards) {
      createDashboard({ name: dashboard.name, target: "single", connections: [connName], panels: dashboard.panels });
    }
  }

  // One federated dashboard per cross-engine relationship, where the "from"
  // side is enabled (users_service, the "to" side, is required up top).
  for (const fed of FEDERATED_DASHBOARDS) {
    if (!byName.has(fed.fromConn)) continue;
    const aggSql = `SELECT c.country, ${fed.yExpr} AS ${fed.yField}
      FROM ${fed.fromConn}.${fed.fromSchema}.${fed.fromTable} f
      JOIN users_service.public.customers c ON c.id = f.customer_id
      GROUP BY c.country ORDER BY ${fed.yField} DESC`;
    const second = fed.secondPanel(fed.fromConn, fed.fromSchema, fed.fromTable);
    createDashboard({
      name: fed.name,
      target: "federated",
      connections: [fed.fromConn, "users_service"],
      panels: [
        {
          title: fed.aggPanelTitle,
          sql: aggSql,
          dialect: "duckdb",
          view: chart(fed.aggChartType, "country", fed.yField),
        },
        { title: second.title, sql: second.sql, dialect: "duckdb", view: second.view },
      ],
    });
  }

  console.log(`[seed] demo login: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}
