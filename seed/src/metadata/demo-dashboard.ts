// A demo admin account (dashboards need a real owner_id — the `users` table
// has no account on a fresh `docker compose up`) plus one sample dashboard
// built from the seeded cross-engine domain. Panel specs match the shape
// lib/types/dashboard.ts's BlockSpec expects (not imported — this subproject
// doesn't depend on the main app's code) and were verified against the real,
// already-passing federated-query example in tests/integration/core.test.ts
// ("federates a cross-database join through DuckDB"): federated queries use
// dialect "duckdb" and reference connections by NAME, not id.
import { getDb, hashPassword, newId } from "../lib/sqlite.js";

const DEMO_EMAIL = "demo@lizard.local";
const DEMO_PASSWORD = "lizard-demo";
const DASHBOARD_NAME = "Demo: customers & orders";

interface BlockSpec {
  title: string;
  query: { target: "single" | "federated"; connections: string[]; sql: string; dialect: string };
  view: {
    kind: "chart";
    chartType: string;
    xField: string | null;
    yFields: string[];
    seriesField: string | null;
    thresholds: null;
  };
  linkTo: null;
  cacheSeconds: null;
}

export function seedDemoDashboard(byName: Map<string, string>): void {
  if (!byName.has("users_service") || !byName.has("orders_service")) {
    console.log("[seed] demo dashboard: users_service/orders_service not seeded, skipping");
    return;
  }

  const db = getDb();

  const existingUser = db.prepare("SELECT id FROM users WHERE email = ?").get(DEMO_EMAIL) as
    | { id: string }
    | undefined;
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

  const existingDashboard = db.prepare("SELECT id FROM dashboards WHERE name = ?").get(DASHBOARD_NAME) as
    | { id: string }
    | undefined;
  if (existingDashboard) {
    console.log(`[seed] dashboard "${DASHBOARD_NAME}": already exists, skipping`);
    return;
  }

  const dashboardId = newId();
  db.prepare(
    "INSERT INTO dashboards (id, name, owner_id, shared, tags, variables, options) VALUES (?, ?, ?, 1, '[]', '[]', '{}')",
  ).run(dashboardId, DASHBOARD_NAME, userId);

  const insertPanel = db.prepare(
    "INSERT INTO panels (id, dashboard_id, chart_spec, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );

  const customersByCountry: BlockSpec = {
    title: "Customers by country",
    query: {
      target: "single",
      connections: ["users_service"],
      sql: "SELECT country, count(*) AS n FROM customers GROUP BY 1 ORDER BY n DESC",
      dialect: "postgres",
    },
    view: { kind: "chart", chartType: "bar", xField: "country", yFields: ["n"], seriesField: null, thresholds: null },
    linkTo: null,
    cacheSeconds: null,
  };
  insertPanel.run(newId(), dashboardId, JSON.stringify(customersByCountry), 0, 0, 6, 8);

  const revenueByCountry: BlockSpec = {
    title: "Revenue by country",
    query: {
      target: "federated",
      connections: ["users_service", "orders_service"],
      sql: `SELECT c.country, count(o.id) AS orders, sum(o.total_cents) AS revenue_cents
            FROM users_service.public.customers c
            JOIN orders_service.public.orders o ON o.customer_id = c.id
            GROUP BY c.country ORDER BY revenue_cents DESC`,
      dialect: "duckdb",
    },
    view: {
      kind: "chart",
      chartType: "bar",
      xField: "country",
      yFields: ["revenue_cents"],
      seriesField: null,
      thresholds: null,
    },
    linkTo: null,
    cacheSeconds: null,
  };
  insertPanel.run(newId(), dashboardId, JSON.stringify(revenueByCountry), 6, 0, 6, 8);

  console.log(`[seed] dashboard "${DASHBOARD_NAME}": created with 2 panels (owner: ${DEMO_EMAIL} / ${DEMO_PASSWORD})`);
}
