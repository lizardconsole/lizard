import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { QueryDialect, QueryResult } from "@/lib/types";
import { NEVER_ABORTED } from "@/lib/timeout";
import { testMetadataUrl } from "../support/metadata-url";

try {
  process.loadEnvFile(".env");
} catch {}
const enabled = !!process.env.LIZARD_LLM_EVAL && !!process.env.LIZARD_LLM_URL;
process.env.LIZARD_METADATA_URL = await testMetadataUrl("ai-eval");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { initMetadataDb, addConnection, addVirtualFk } = await import("@/lib/metadata/store");
const { runGuardedQuery } = await import("@/lib/execute");
const { planQuery } = await import("@/app/api/ai");

type Rows = unknown[][];

interface EvalCase {
  question: string;
  scope: string[];
  compare: "scalar" | "rows";
  reference(): Promise<Rows>;
}

interface Outcome {
  question: string;
  pass: boolean;
  sql: string;
  detail: string;
}

const credentials = {
  readUser: "lizard_read",
  readPassword: "lizard_read",
  writeUser: "lizard_write",
  writePassword: "lizard_write",
  ssl: false,
  allowedSchemas: null,
  options: null,
};

function values(result: QueryResult): Rows {
  return result.rows.map((row) => Object.values(row));
}

async function single(connection: string, dialect: QueryDialect, sql: string): Promise<Rows> {
  return values(await runGuardedQuery({ target: "single", connections: [connection], dialect, sql }, { signal: NEVER_ABORTED }));
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "null";
  const n =
    typeof value === "number" || (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) ? Number(value) : NaN;
  return Number.isNaN(n) ? String(value).trim().toLowerCase() : String(Math.round(n * 100) / 100);
}

function rowKey(row: unknown[]): string {
  return row.map(cell).sort().join("|");
}

function matches(compare: EvalCase["compare"], actual: Rows, expected: Rows): boolean {
  if (compare === "scalar") return cell(actual[0]?.find((v) => !Number.isNaN(Number(v)))) === cell(expected[0]?.[0]);
  const want = expected.map(rowKey).sort();
  const got = actual.map(rowKey).sort();
  return want.length === got.length && want.every((key, i) => key === got[i]);
}

const CASES: EvalCase[] = [
  {
    question: "How many customers are there?",
    scope: ["users_service"],
    compare: "scalar",
    reference: () => single("users_service", "postgres", "SELECT count(*) FROM public.customers"),
  },
  {
    question: "How many customers are from India?",
    scope: ["users_service"],
    compare: "scalar",
    reference: () => single("users_service", "postgres", "SELECT count(*) FROM public.customers WHERE country = 'IN'"),
  },
  {
    question: "Number of customers per country",
    scope: ["users_service"],
    compare: "rows",
    reference: () => single("users_service", "postgres", "SELECT country, count(*) FROM public.customers GROUP BY country"),
  },
  {
    question: "How many leads are qualified?",
    scope: ["users_service"],
    compare: "scalar",
    reference: () => single("users_service", "postgres", "SELECT count(*) FROM crm.leads WHERE status = 'qualified'"),
  },
  {
    question: "How many leads came from referrals?",
    scope: ["users_service"],
    compare: "scalar",
    reference: () => single("users_service", "postgres", "SELECT count(*) FROM crm.leads WHERE source = 'referral'"),
  },
  {
    question: "What is the average order total in cents?",
    scope: ["orders_service"],
    compare: "scalar",
    reference: () => single("orders_service", "postgres", "SELECT avg(total_cents) FROM public.orders"),
  },
  {
    question: "What is the highest total quantity sold for any single product?",
    scope: ["orders_service"],
    compare: "scalar",
    reference: () =>
      single("orders_service", "postgres", "SELECT max(q) FROM (SELECT sum(qty) AS q FROM public.order_items GROUP BY product_id) s"),
  },
  {
    question: "How many open support tickets are there?",
    scope: ["support_service"],
    compare: "scalar",
    reference: () => single("support_service", "mysql", "SELECT count(*) FROM tickets WHERE status = 'open'"),
  },
  {
    question: "Count support tickets by status",
    scope: ["support_service"],
    compare: "rows",
    reference: () => single("support_service", "mysql", "SELECT status, count(*) FROM tickets GROUP BY status"),
  },
  {
    question: "How many page views were on the pricing page?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", 'db.page_views.countDocuments({ path: "/pricing" })'),
  },
  {
    question: "How many sessions are still active, i.e. have not ended?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", "db.sessions.countDocuments({ ended_at: null })"),
  },
  {
    question: "How many carts were abandoned?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", 'db.carts.countDocuments({ status: "abandoned" })'),
  },
  {
    question: "How many sessions took part in experiment exp_105?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", 'db.sessions.countDocuments({ "experiments.exp_105": { $exists: true } })'),
  },
  {
    question: "How many carts contain product 42?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", 'db.carts.countDocuments({ "items.product_id": 42 })'),
  },
  {
    question: "How many carts have a linked order that was refunded?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", 'db.carts.countDocuments({ "linkedOrders.status": "refunded" })'),
  },
  {
    question: "How many customer activity records are in the west region?",
    scope: ["events_service"],
    compare: "scalar",
    reference: () => single("events_service", "mongo", 'db.customer_activity.countDocuments({ region: "west" })'),
  },
  {
    question: "How many support tickets were opened by customers from Germany?",
    scope: ["users_service", "support_service"],
    compare: "scalar",
    async reference() {
      const ids = (await single("users_service", "postgres", "SELECT id FROM public.customers WHERE country = 'DE'")).map(([id]) =>
        Number(id),
      );
      return single("support_service", "mysql", `SELECT count(*) FROM tickets WHERE customer_id IN (${ids.join(", ") || "NULL"})`);
    },
  },
];

const outcomes: Outcome[] = [];

describe.skipIf(!enabled)("AI query evals (LIZARD_LLM_EVAL=1, needs the seed fleet and LIZARD_LLM_URL)", () => {
  beforeAll(async () => {
    await initMetadataDb();
    const users = await addConnection({
      ...credentials,
      name: "users_service",
      engine: "postgres",
      host: "localhost",
      port: 54321,
      database: "users_service",
    });
    await addConnection({
      ...credentials,
      name: "orders_service",
      engine: "postgres",
      host: "localhost",
      port: 54322,
      database: "orders_service",
    });
    const support = await addConnection({
      ...credentials,
      name: "support_service",
      engine: "mysql",
      host: "localhost",
      port: 33061,
      database: "support_service",
    });
    await addConnection({
      ...credentials,
      name: "events_service",
      engine: "mongo",
      host: "localhost",
      port: 27018,
      database: "events_service",
    });
    await addVirtualFk({
      fromConnection: support.id,
      fromSchema: "support_service",
      fromTable: "tickets",
      toConnection: users.id,
      toSchema: "public",
      toTable: "customers",
      pairs: [{ from: "customer_id", to: "id" }],
      constants: [],
      label: "customer",
      joinHint: null,
    });
  });

  afterAll(() => {
    const passed = outcomes.filter((o) => o.pass).length;
    console.log(`\nAI eval: ${passed}/${outcomes.length} passed`);
    for (const o of outcomes)
      console.log(`${o.pass ? "PASS" : "FAIL"}  ${o.question}${o.pass ? "" : `\n      ${o.detail}\n      ${o.sql}`}`);
  });

  for (const c of CASES) {
    it(
      c.question,
      async () => {
        const outcome: Outcome = { question: c.question, pass: false, sql: "", detail: "" };
        outcomes.push(outcome);
        const gen = planQuery(c.question, c.scope, {
          autoDetectRelations: false,
          signal: NEVER_ABORTED,
          actor: undefined,
          initialMessages: undefined,
          schemas: undefined,
          maxExplorationSteps: 8,
          temperature: 0,
        });
        let step = await gen.next();
        while (!step.done) step = await gen.next();
        const { plan } = step.value;
        outcome.sql = plan.sql;

        const [actual, expected] = await Promise.all([
          runGuardedQuery(
            { target: plan.target, connections: plan.connections, dialect: plan.dialect, sql: plan.sql },
            { signal: NEVER_ABORTED },
          ).then(values),
          c.reference(),
        ]);
        outcome.pass = matches(c.compare, actual, expected);
        outcome.detail = `expected ${JSON.stringify(expected.slice(0, 10))}, got ${JSON.stringify(actual.slice(0, 10))}`;
        expect(outcome.pass, outcome.detail).toBe(true);
      },
      180_000,
    );
  }
});
